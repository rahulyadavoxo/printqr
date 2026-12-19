/**
 * Parchi PDF with real text. The browser has already laid every word out (line breaks, justification, hyphens), so
 * each word is written into the PDF at the box the browser gave it, in the same typeface, embedded (subset) from the
 * same font files the page uses. The text can be selected, searched and copied, and stays sharp at any zoom.
 *
 * Words the embedded font cannot draw faithfully are painted instead, at print resolution, onto one transparent
 * picture laid over the page: Hindi and other scripts whose letters join and stack (pdf-lib places glyphs one after
 * another and does not apply the mark positioning they need), and any symbol missing from the font.
 */
import type { PDFDocument, PDFFont, PDFPage } from 'pdf-lib'
import type { Guide } from './parchiLayout'
import { Ctx, WordPiece, baselineIn, eachWord, fontOf, paintPiece } from './parchiRaster'

type PdfLib = typeof import('pdf-lib')

const GS = 'https://fonts.gstatic.com/s/'
/** Static TTF files of the typefaces Parchi offers: regular, bold, italic, bold italic ('' = not made). */
const FILES: Record<string, [string, string, string, string]> = {
  'atkinson hyperlegible': ['atkinsonhyperlegible/v12/9Bt23C1KxNDXMspQ1lPyU89-1h6ONRlW45GE5ZgvewU.ttf', 'atkinsonhyperlegible/v12/9Bt73C1KxNDXMspQ1lPyU89-1h6ONRlW45G8WbcNcy-IZF0.ttf', 'atkinsonhyperlegible/v12/9Bt43C1KxNDXMspQ1lPyU89-1h6ONRlW45G055ItWQeCbA.ttf', 'atkinsonhyperlegible/v12/9Bt93C1KxNDXMspQ1lPyU89-1h6ONRlW45G056qRdiWKRl-uFQ.ttf'],
  'courier prime': ['courierprime/v11/u-450q2lgwslOqpF_6gQ8kELWwZjXe__.ttf', 'courierprime/v11/u-4k0q2lgwslOqpF_6gQ8kELY7pMf-fVrPHp.ttf', 'courierprime/v11/u-4n0q2lgwslOqpF_6gQ8kELawRpX839pvk.ttf', 'courierprime/v11/u-4i0q2lgwslOqpF_6gQ8kELawRR4-LfrtPrNX0.ttf'],
  kalam: ['kalam/v18/YA9dr0Wd4kDdMuhWMiDDsg.ttf', 'kalam/v18/YA9Qr0Wd4kDdMtDqHQLLmCMItw.ttf', '', ''],
  'noto sans': ['notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyD9A99d41X6zQ.ttf', 'notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyAaBN9d41X6zQ.ttf', 'notosans/v42/o-0kIpQlx3QUlC5A4PNr4C5OaxRsfNNlKbCePevHtVtX57DGjDU1QDce6VfYz2tZ.ttf', 'notosans/v42/o-0kIpQlx3QUlC5A4PNr4C5OaxRsfNNlKbCePevHtVtX57DGjDU1QNAZ6VfYz2tZ.ttf'],
  'noto serif': ['notoserif/v33/ga6iaw1J5X9T9RW6j9bNVls-hfgvz8JcMofYTa32J4wsL2JAlAhZqFCjwM0Nhq4.ttf', 'notoserif/v33/ga6iaw1J5X9T9RW6j9bNVls-hfgvz8JcMofYTa32J4wsL2JAlAhZT1ejwM0Nhq4.ttf', 'notoserif/v33/ga6saw1J5X9T9RW6j9bNfFIMZhhWnFTyNZIQD1-_FXP0RgnaOg9MYBNLg8cPpKzCzg.ttf', 'notoserif/v33/ga6saw1J5X9T9RW6j9bNfFIMZhhWnFTyNZIQD1-_FXP0RgnaOg9MYBOshMcPpKzCzg.ttf'],
  'roboto condensed': ['robotocondensed/v31/ieVo2ZhZI2eCN5jzbjEETS9weq8-_d6T_POl0fRJeyWyovBJ73tBKQ.ttf', 'robotocondensed/v31/ieVo2ZhZI2eCN5jzbjEETS9weq8-_d6T_POl0fRJeyVVpfBJ73tBKQ.ttf', 'robotocondensed/v31/ieVW2ZhZI2eCN5jzbjEETS9weq8-19ehAyvMum7nfDB64RgK5XljK9SL.ttf', 'robotocondensed/v31/ieVW2ZhZI2eCN5jzbjEETS9weq8-19ehAyvMum7nfDB64f8N5XljK9SL.ttf']
}

/** CSS family names (lower case) that are drawn with one of the files above. Device fonts get the closest match. */
function familyFile(stack: string): string {
  for (const raw of stack.split(',')) {
    const f = raw.trim().replace(/^["']|["']$/g, '').toLowerCase()
    if (FILES[f]) return f
    if (f === 'noto sans devanagari' || f === 'nirmala ui' || f === 'mangal') return 'noto sans'
    if (f === 'noto serif devanagari' || f === 'georgia' || f === 'times new roman' || f === 'serif') return 'noto serif'
    if (f === 'ui-monospace' || f === 'menlo' || f === 'consolas' || f === 'courier new' || f === 'monospace') return 'courier prime'
    if (f === 'arial narrow') return 'roboto condensed'
    if (f === 'segoe print' || f === 'comic sans ms' || f === 'cursive') return 'kalam'
  }
  return 'noto sans'
}

const fileCache = new Map<string, Promise<ArrayBuffer>>()
function fetchFile(path: string): Promise<ArrayBuffer> {
  let p = fileCache.get(path)
  if (!p) {
    p = fetch(GS + path, { mode: 'cors' }).then((r) => { if (!r.ok) throw new Error(`font ${r.status}`); return r.arrayBuffer() })
    p.catch(() => fileCache.delete(path))
    fileCache.set(path, p)
  }
  return p
}

/** Scripts whose letters change shape or stack (or combining marks): painted, not written as text. */
const COMPLEX = /[\u0300-\u036f\u0483-\u0489\u0591-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u1ab0-\u1aff\u1dc0-\u1dff\u200c\u200d\u20d0-\u20ff\ua8e0-\ua8ff\ufe20-\ufe2f]/

type Face = { font: PDFFont; chars: Set<number>; skew: boolean }

/** The fonts of one PDF, embedded on first use. */
export class FontBank {
  private faces = new Map<string, Promise<Face>>()
  constructor(private pdf: PDFDocument) {}
  get(cs: CSSStyleDeclaration): Promise<Face> {
    const fam = familyFile(cs.fontFamily)
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600
    const ital = cs.fontStyle !== 'normal'
    const files = FILES[fam]
    let i = (bold ? 1 : 0) + (ital ? 2 : 0)
    let skew = false
    if (!files[i]) { i = bold ? 1 : 0; skew = ital }
    const key = files[i]
    let p = this.faces.get(key)
    if (!p) {
      p = fetchFile(key).then(async (buf) => {
        // parse once through the wrapped kit first, so subsetSafe is settled before choosing how to embed
        if (!subsetSafe && kitRef) { try { kitRef.create(new Uint8Array(buf)) } catch { /* embedFont reports it */ } }
        const font = await this.pdf.embedFont(buf, { subset: subsetSafe })
        return { font, chars: new Set(font.getCharacterSet()), skew: false }
      })
      this.faces.set(key, p)
    }
    return skew ? p.then((f) => ({ ...f, skew: true })) : p
  }
  /** Fetches the regular and bold files of the families on these sheets up front (fails fast when offline). */
  async warm(stacks: string[]) {
    const fams = [...new Set(stacks.map(familyFile))]
    await Promise.all(fams.flatMap((f) => [FILES[f][0], FILES[f][1]].filter(Boolean).map(fetchFile)))
  }
}

/**
 * Whether subsetting is safe. fontkit's TrueType subsetter copies each glyph's bytes as they are and then, when the
 * subset is small, writes the short `loca` form, which stores offsets halved. Fonts whose glyphs are not padded to an
 * even length (many Google Fonts files: Noto Sans, Noto Serif, Kalam) then get odd offsets cut in half and most letters
 * vanish. The subsetter is wrapped below to pad every copied glyph to an even length; if that cannot be done, fonts
 * are embedded whole instead.
 */
let subsetSafe = false
let kitRef: Kit | null = null
const padded = new WeakSet<object>()
type Kit = { create: (buf: Uint8Array, name?: string) => { createSubset: () => object } }
type GlyphBuf = ArrayLike<number> & { length: number }
type SubsetProto = { _addGlyph?: (this: SubsetSelf, gid: number) => number }
type SubsetSelf = { glyf: GlyphBuf[]; offset: number }

function padSubsetter(subset: object) {
  const proto = Object.getPrototypeOf(subset) as SubsetProto | null
  if (!proto || padded.has(proto)) return
  const orig = proto._addGlyph
  if (typeof orig !== 'function') return
  proto._addGlyph = function (gid: number) {
    const i = orig.call(this, gid)
    const b = this.glyf[i]
    if (b && b.length % 2) {
      const C = (b as { constructor: { alloc?: (n: number) => GlyphBuf & Record<number, number> } }).constructor
      const nb = typeof C.alloc === 'function' ? C.alloc(b.length + 1) : (new Uint8Array(b.length + 1) as unknown as GlyphBuf & Record<number, number>)
      for (let j = 0; j < b.length; j++) nb[j] = b[j]
      this.glyf[i] = nb
      this.offset += 1
    }
    return i
  }
  padded.add(proto)
  subsetSafe = true
}

export const registerFontkit = async (pdf: PDFDocument) => {
  const fk = (await import('@pdf-lib/fontkit')).default as unknown as Kit
  const kit: Kit = {
    create(buf, name) {
      const f = fk.create(buf, name)
      try { padSubsetter(f.createSubset()) } catch { /* left whole: see subsetSafe */ }
      return f
    }
  }
  kitRef = kit
  pdf.registerFontkit(kit as unknown as Parameters<PDFDocument['registerFontkit']>[0])
}

function parseColor(c: string): [number, number, number, number] {
  const m = /rgba?\(([^)]+)\)/.exec(c)
  if (!m) return [0, 0, 0, 1]
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  return [(p[0] || 0) / 255, (p[1] || 0) / 255, (p[2] || 0) / 255, p.length > 3 ? p[3] : 1]
}

export type PageOpts = {
  /** paper size in mm */
  W: number; H: number
  /** chits whose content prints upside down; they are laid out upright in `sheet` and turned here */
  turned: HTMLElement[]
  /** the whole page prints turned 180° */
  rot: boolean
  guides: Guide[]
  guideCol: string
  scissors: string
  /** resolution of the picture laid over the page for painted words */
  dpi: number
  title: string
}

/** Writes one laid-out sheet (`sheet` must be in the document, upright) as a new PDF page. */
export async function vectorPage(lib: PdfLib, pdf: PDFDocument, bank: FontBank, sheet: HTMLElement, o: PageOpts): Promise<PDFPage> {
  const { rgb, degrees, pushGraphicsState, popGraphicsState, setCharacterSqueeze } = lib
  const Wpt = (o.W / 25.4) * 72, Hpt = (o.H / 25.4) * 72
  const page = pdf.addPage([Wpt, Hpt])
  const sr = sheet.getBoundingClientRect()
  const ox = sr.left, oy = sr.top
  const Wpx = sr.width, Hpx = sr.height
  const K = Wpt / Wpx // px -> pt (0.75 at 1:1)
  const turnBoxes = o.turned.map((t) => ({ el: t, r: t.getBoundingClientRect() }))
  const turnOf = (el: Element): DOMRect | null => {
    for (const t of turnBoxes) if (t.el.contains(el)) return t.r
    return null
  }
  /** sheet px point -> PDF pt point, and how many half turns the content takes */
  const xf = (x: number, y: number, tb: DOMRect | null): [number, number] => {
    let px = x - ox, py = y - oy
    if (tb) { px = 2 * (tb.left - ox + tb.width / 2) - px; py = 2 * (tb.top - oy + tb.height / 2) - py }
    if (o.rot) { px = Wpx - px; py = Hpx - py }
    return [px * K, Hpt - py * K]
  }
  const turns = (tb: DOMRect | null) => ((tb ? 1 : 0) + (o.rot ? 1 : 0)) % 2
  const rect = (r: DOMRect, tb: DOMRect | null) => {
    const [x1, y1] = xf(r.left, r.top, tb), [x2, y2] = xf(r.right, r.bottom, tb)
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
  }

  // highlights, then outlines and rules, then words
  sheet.querySelectorAll('mark').forEach((mk) => {
    const [r, g, b, a] = parseColor(getComputedStyle(mk).backgroundColor)
    const tb = turnOf(mk)
    for (const cr of mk.getClientRects()) page.drawRectangle({ ...rect(cr, tb), color: rgb(r, g, b), opacity: a })
  })
  sheet.querySelectorAll<HTMLElement>('.pc-ol').forEach((el) => {
    const q = rect(el.getBoundingClientRect(), null)
    page.drawRectangle({ x: q.x + 0.3, y: q.y + 0.3, width: q.width - 0.6, height: q.height - 0.6, borderColor: rgb(0.71, 0.71, 0.71), borderWidth: 0.56, borderDashArray: [2.25, 1.5] })
  })
  sheet.querySelectorAll<HTMLElement>('hr, .pc-cal-line').forEach((el) => {
    const cs = getComputedStyle(el)
    const [r, g, b] = parseColor(cs.borderTopColor)
    const br = el.getBoundingClientRect()
    const th = Math.max(0.5, parseFloat(cs.borderTopWidth) || 0.75)
    page.drawRectangle({ ...rect(new DOMRect(br.left, br.top, br.width, th), turnOf(el)), color: rgb(r, g, b), opacity: Number(cs.opacity) || 1 })
  })

  const scratch = document.createElement('canvas').getContext('2d') as Ctx
  const painted: { p: WordPiece; tb: DOMRect | null }[] = []
  const pieces: { p: WordPiece; tb: DOMRect | null }[] = []
  eachWord(sheet, scratch, (p) => pieces.push({ p, tb: turnOf(p.el) }))
  for (const { p, tb } of pieces) {
    const face = await bank.get(p.cs)
    const plain = !COMPLEX.test(p.text) && [...p.text].every((ch) => face.chars.has(ch.codePointAt(0)!))
    if (!plain) { painted.push({ p, tb }); continue }
    scratch.font = fontOf(p.cs)
    scratch.letterSpacing = p.cs.letterSpacing === 'normal' ? '0px' : p.cs.letterSpacing
    const size = parseFloat(p.cs.fontSize) * K
    const base = baselineIn(scratch, p.text, p.r)
    const natural = face.font.widthOfTextAtSize(p.text, size)
    const target = p.r.width * K
    const sq = natural > 0 ? Math.min(1.6, Math.max(0.6, target / natural)) : 1
    const [x, y] = xf(p.r.left, base, tb)
    const [r, g, b, a] = parseColor(p.cs.color)
    const rot = turns(tb) ? 180 : 0
    const fix = Math.abs(sq - 1) > 0.004
    if (fix) page.pushOperators(pushGraphicsState(), setCharacterSqueeze(sq * 100))
    page.drawText(p.text, { x, y, size, font: face.font, color: rgb(r, g, b), opacity: a, rotate: degrees(rot), ySkew: face.skew ? degrees(rot ? -12 : 12) : undefined })
    if (fix) page.pushOperators(popGraphicsState())
    if (p.under) {
      const w = scratch.measureText(p.text.replace(/-$/, '')).width
      page.drawRectangle({ ...rect(new DOMRect(p.r.left, p.r.bottom - p.r.height * 0.14, w, Math.max(0.5, p.r.height * 0.06)), tb), color: rgb(r, g, b), opacity: a })
    }
  }

  // cut guides: drawn in page millimetres; only the page turn applies to them
  const mm = (v: number) => (v / 25.4) * 72
  const gp = (x: number, y: number): [number, number] => (o.rot ? [Wpt - mm(x), mm(y)] : [mm(x), Hpt - mm(y)])
  const [gr, gg, gb] = parseColor(o.guideCol)
  for (const g of o.guides) {
    if (g.k === 'line') {
      const [x1, y1] = gp(g.x1, g.y1), [x2, y2] = gp(g.x2, g.y2)
      page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: mm(g.st === 'fold' ? 0.15 : 0.18), color: rgb(gr, gg, gb), dashArray: g.st === 'dash' ? [mm(1.4), mm(1)] : g.st === 'fold' ? [mm(0.3), mm(0.7)] : undefined })
    } else {
      const [x, y] = gp(g.x, g.y)
      page.drawSvgPath(o.scissors, { x, y, scale: mm(1), rotate: degrees(-(g.rot + (o.rot ? 180 : 0))), borderColor: rgb(gr, gg, gb), borderWidth: mm(0.22) / mm(1) })
    }
  }

  // the painted words, on one transparent picture over the page
  if (painted.length) {
    const k = o.dpi / 96
    const c = document.createElement('canvas')
    c.width = Math.round(Wpx * k); c.height = Math.round(Hpx * k)
    const g = c.getContext('2d') as Ctx
    for (const { p, tb } of painted) {
      g.setTransform(k, 0, 0, k, 0, 0)
      if (o.rot) { g.translate(Wpx, Hpx); g.scale(-1, -1) }
      if (tb) { const cx = tb.left - ox + tb.width / 2, cy = tb.top - oy + tb.height / 2; g.translate(2 * cx, 2 * cy); g.scale(-1, -1) }
      paintPiece(g, p, ox, oy)
    }
    const blob = await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/png'))
    c.width = c.height = 0
    const img = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer()))
    page.drawImage(img, { x: 0, y: 0, width: Wpt, height: Hpt })
  }
  return page
}
