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

type Ctx = CanvasRenderingContext2D & { letterSpacing?: string }

function fontOf(cs: CSSStyleDeclaration) {
  return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
}

/** Paints one text piece whose box (CSS px, relative to the sheet) is `r`. */
function paint(g: Ctx, text: string, r: DOMRect, ox: number, oy: number) {
  const m = g.measureText(text)
  const asc = m.fontBoundingBoxAscent
  const desc = m.fontBoundingBoxDescent
  // a text box is as tall as the font's ascent + descent; centre the font's own box in it
  const base = asc != null && desc != null ? r.top - oy + (r.height - (asc + desc)) / 2 + asc : r.top - oy + r.height * 0.8
  g.fillText(text, r.left - ox, base)
}

export function rasterSheet(sheet: HTMLElement, dpi: number): HTMLCanvasElement {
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
  const range = document.createRange()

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
  sheet.querySelectorAll<HTMLElement>('hr').forEach((el) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    g.save()
    g.globalAlpha = Number(cs.opacity) || 1
    g.fillStyle = cs.borderTopColor
    g.fillRect(r.left - ox, r.top - oy, r.width, Math.max(0.5, parseFloat(cs.borderTopWidth) || 0.75))
    g.restore()
  })

  const tw = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode() as Text | null; n; n = tw.nextNode() as Text | null) {
    const text = n.nodeValue || ''
    if (!text.trim()) continue
    const el = n.parentElement
    if (!el) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    g.font = fontOf(cs)
    g.fillStyle = cs.color
    g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing
    g.textBaseline = 'alphabetic'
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
      if (rects.length === 1) {
        paint(g, mt[0], rects[0], ox, oy)
        if (under) g.fillRect(rects[0].left - ox, rects[0].bottom - oy - rects[0].height * 0.14, rects[0].width, Math.max(0.5, rects[0].height * 0.06))
        continue
      }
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
      parts.forEach((p, i) => {
        const last = i === parts.length - 1
        paint(g, p.s + (hyph && !last ? '-' : ''), p.r, ox, oy)
        if (under) g.fillRect(p.r.left - ox, p.r.bottom - oy - p.r.height * 0.14, g.measureText(p.s).width, Math.max(0.5, p.r.height * 0.06))
      })
    }
  }
  range.detach?.()
  g.setTransform(1, 0, 0, 1, 0, 0)
  return c
}
