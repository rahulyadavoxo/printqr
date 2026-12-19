/**
 * Parchi PDF: draws a laid-out sheet onto a canvas at print resolution. The browser has already placed every word
 * (line breaks, justification, Hindi shaping), so this reads each word's box from the page and paints the word there
 * with the same font. That keeps the PDF identical to the preview and the printed sheet.
 */

const SEG = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string; index: number }> } }).Segmenter

function graphemeStarts(s: string): number[] {
  if (SEG) return [...new SEG(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.index)
  const out: number[] = []
  let i = 0
  for (const ch of s) { out.push(i); i += ch.length }
  return out
}

export type Ctx = CanvasRenderingContext2D & { letterSpacing?: string }

export function fontOf(cs: CSSStyleDeclaration) {
  return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
}

/** One piece of a word on one line, with its box (CSS px, page coordinates) and the element whose style it takes. */
export type WordPiece = { text: string; r: DOMRect; el: HTMLElement; cs: CSSStyleDeclaration; under: boolean }

/**
 * Walks every word in `root` and hands each line-piece of it to `cb`, with the text it shows (a word broken by
 * hyphenation gets its hyphen back). `g` is a scratch canvas used to measure text.
 */
export function eachWord(root: HTMLElement, g: Ctx, cb: (p: WordPiece) => void) {
  const range = document.createRange()
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
    const text = n.nodeValue || ''
    if (!text.trim()) continue
    const el = n.parentElement
    if (!el) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    g.font = fontOf(cs)
    g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing
    const hyph = cs.hyphens === 'auto' || (cs as unknown as Record<string, string>).webkitHyphens === 'auto'
    const under = !!el.closest('u')
    const re = /\S+/g
    let mt: RegExpExecArray | null
    while ((mt = re.exec(text))) {
      const a = mt.index, b = a + mt[0].length
      range.setStart(n, a); range.setEnd(n, b)
      // one box per line (a line can report several pieces of one word, e.g. around the hyphen)
      const rects: DOMRect[] = []
      for (const r of range.getClientRects()) {
        if (r.width <= 0) continue
        const prev = rects[rects.length - 1]
        if (prev && Math.abs(prev.top - r.top) < r.height / 2) {
          const l = Math.min(prev.left, r.left), rt = Math.max(prev.right, r.right)
          rects[rects.length - 1] = new DOMRect(l, Math.min(prev.top, r.top), rt - l, Math.max(prev.height, r.height))
        } else rects.push(r)
      }
      if (!rects.length) continue
      if (rects.length === 1) { cb({ text: mt[0], r: rects[0], el, cs, under }); continue }
      // the word was broken across lines (hyphenation or a very long word). Single-letter boxes are unreliable next
      // to the break, so match each line's box width against the measured width of the word's last letters.
      const word = mt[0]
      const cuts = graphemeStarts(word).concat(word.length)
      let end = cuts.length - 1
      const parts: { s: string; r: DOMRect }[] = []
      for (let j = rects.length - 1; j >= 0; j--) {
        const r = rects[j]
        let start = 0
        if (j > 0) {
          let best = end, diff = Infinity
          for (let i = end - 1; i >= 1; i--) {
            const d = Math.abs(g.measureText(word.slice(cuts[i], cuts[end])).width - r.width)
            if (d < diff) { diff = d; best = i } else if (d > diff + r.height) break
          }
          start = best
        }
        parts.unshift({ s: word.slice(cuts[start], cuts[end]), r })
        end = start
        if (end <= 0) break
      }
      parts.forEach((p, i) => cb({ text: p.s + (hyph && i < parts.length - 1 ? '-' : ''), r: p.r, el, cs, under }))
    }
  }
  range.detach?.()
}

/** Baseline (CSS px, same frame as `r`) of text drawn in `g`'s current font inside the line box `r`. */
export function baselineIn(g: Ctx, text: string, r: DOMRect): number {
  const m = g.measureText(text)
  const asc = m.fontBoundingBoxAscent
  const desc = m.fontBoundingBoxDescent
  // a text box is as tall as the font's ascent + descent; centre the font's own box in it
  return asc != null && desc != null ? r.top + (r.height - (asc + desc)) / 2 + asc : r.top + r.height * 0.8
}

/** Paints one word piece onto `g` (whose transform maps sheet CSS px), relative to the sheet's top-left (ox, oy). */
export function paintPiece(g: Ctx, p: WordPiece, ox: number, oy: number) {
  g.font = fontOf(p.cs)
  g.letterSpacing = p.cs.letterSpacing === 'normal' ? '0px' : p.cs.letterSpacing
  g.fillStyle = p.cs.color
  g.textBaseline = 'alphabetic'
  g.fillText(p.text, p.r.left - ox, baselineIn(g, p.text, p.r) - oy)
  if (p.under) g.fillRect(p.r.left - ox, p.r.bottom - oy - p.r.height * 0.14, g.measureText(p.text.replace(/-$/, '')).width, Math.max(0.5, p.r.height * 0.06))
}

/** Rotates the given boxes (CSS px relative to the sheet) of a painted canvas 180° in place. */
function turnBoxes(c: HTMLCanvasElement, boxes: DOMRect[], k: number) {
  const g = c.getContext('2d')!
  for (const b of boxes) {
    const x = Math.round(b.left * k), y = Math.round(b.top * k), w = Math.round(b.width * k), h = Math.round(b.height * k)
    if (w <= 0 || h <= 0) continue
    const t = document.createElement('canvas')
    t.width = w; t.height = h
    const tg = t.getContext('2d')!
    tg.translate(w, h); tg.rotate(Math.PI); tg.drawImage(c, x, y, w, h, 0, 0, w, h)
    g.clearRect(x, y, w, h)
    g.fillStyle = '#fff'; g.fillRect(x, y, w, h)
    g.drawImage(t, x, y)
    t.width = t.height = 0
  }
}

/**
 * The whole sheet as an image. `turned` are chit elements whose content prints upside down (they are laid out
 * upright and turned here).
 */
export function rasterSheet(sheet: HTMLElement, dpi: number, turned: HTMLElement[] = []): HTMLCanvasElement {
  const sr = sheet.getBoundingClientRect()
  const k = dpi / 96
  const c = document.createElement('canvas')
  c.width = Math.round(sr.width * k)
  c.height = Math.round(sr.height * k)
  const g = c.getContext('2d') as Ctx
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.setTransform(k, 0, 0, k, 0, 0)
  const ox = sr.left, oy = sr.top

  // highlight backgrounds first, then outlines and rules, then the words on top
  sheet.querySelectorAll('mark').forEach((mk) => {
    g.fillStyle = getComputedStyle(mk).backgroundColor
    for (const r of mk.getClientRects()) g.fillRect(r.left - ox, r.top - oy, r.width, r.height)
  })
  sheet.querySelectorAll<HTMLElement>('.pc-ol').forEach((el) => {
    const r = el.getBoundingClientRect()
    g.save()
    g.strokeStyle = '#b5b5b5'; g.lineWidth = 0.75; g.setLineDash([3, 2])
    g.strokeRect(r.left - ox + 0.4, r.top - oy + 0.4, r.width - 0.8, r.height - 0.8)
    g.restore()
  })
  sheet.querySelectorAll<HTMLElement>('hr, .pc-cal-line').forEach((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    g.save()
    g.globalAlpha = Number(cs.opacity) || 1
    g.fillStyle = cs.borderTopColor
    g.fillRect(r.left - ox, r.top - oy, r.width, Math.max(0.5, parseFloat(cs.borderTopWidth) || 0.75))
    g.restore()
  })
  eachWord(sheet, g, (p) => paintPiece(g, p, ox, oy))
  g.setTransform(1, 0, 0, 1, 0, 0)
  if (turned.length) turnBoxes(c, turned.map((t) => { const r = t.getBoundingClientRect(); return new DOMRect(r.left - ox, r.top - oy, r.width, r.height) }), k)
  return c
}
