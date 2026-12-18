/**
 * Parchi: the pure parts (no DOM). Paper, the grid of chits, which chit face text goes to next, where a back lands
 * on the reverse sheet, and the cut guides. Sizes are in millimetres unless a name says px.
 */

export type Paper = 'a4' | 'letter' | 'legal' | 'custom'
export type FontId = 'sans' | 'serif' | 'mono' | 'narrow' | 'hand' | 'deva'
export type Cut = 'none' | 'solid' | 'dashed' | 'scissors' | 'ticks'
export type Side = 'f' | 'b'

export type Shrink = { sym: boolean; abbr: boolean; script: boolean; filler: boolean; vowels: boolean }

export type Settings = {
  paper: Paper
  pw: number // custom paper width
  ph: number // custom paper height
  land: boolean
  gridBy: 'count' | 'size'
  cols: number
  rows: number
  cw: number // chit width when gridBy = size
  ch: number // chit height when gridBy = size
  margin: number
  gx: number // gutter across (between columns)
  gy: number // gutter down (between rows)
  pad: number // padding inside a chit
  read: 'rows' | 'cols' // chit order on a sheet
  font: FontId
  size: number // pt
  lh: number // line height, x font size
  ls: number // letter spacing, em
  pgap: number // gap between paragraphs, em
  align: 'left' | 'justify'
  hyph: boolean
  sides: 1 | 2
  order: 'pair' | 'fronts'
  flip: 'long' | 'short'
  rot: boolean
  printSides: 'both' | 'fronts' | 'backs'
  cut: Cut
  nums: boolean
  outline: boolean
  ink: boolean
  through: boolean
  shrink: Shrink
}

export const DEFAULTS: Settings = {
  paper: 'a4', pw: 210, ph: 297, land: false,
  gridBy: 'count', cols: 4, rows: 3, cw: 50, ch: 70,
  margin: 6, gx: 4, gy: 4, pad: 2.5, read: 'rows',
  font: 'sans', size: 7, lh: 1.25, ls: 0, pgap: 0.35, align: 'left', hyph: false,
  sides: 2, order: 'pair', flip: 'long', rot: false, printSides: 'both',
  cut: 'dashed', nums: true, outline: true, ink: false, through: false,
  shrink: { sym: false, abbr: false, script: false, filler: false, vowels: false }
}

/** Fills gaps in settings read from storage or a file (older versions, hand edits) with defaults, and clamps numbers. */
export function cleanSettings(x: unknown): Settings {
  const s = { ...DEFAULTS, ...(x && typeof x === 'object' ? (x as Partial<Settings>) : {}) }
  s.shrink = { ...DEFAULTS.shrink, ...(s.shrink || {}) }
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d
  }
  s.pw = num(s.pw, 210, 50, 600); s.ph = num(s.ph, 297, 50, 900)
  s.cols = Math.round(num(s.cols, 4, 1, 12)); s.rows = Math.round(num(s.rows, 2, 1, 16))
  s.cw = num(s.cw, 50, 10, 500); s.ch = num(s.ch, 70, 10, 800)
  s.margin = num(s.margin, 6, 0, 40); s.gx = num(s.gx, 4, 0, 30); s.gy = num(s.gy, 4, 0, 30); s.pad = num(s.pad, 2.5, 0, 15)
  s.size = num(s.size, 7, 3, 24); s.lh = num(s.lh, 1.25, 0.9, 2.5); s.ls = num(s.ls, 0, -0.1, 0.3); s.pgap = num(s.pgap, 0.35, 0, 2)
  if (!['a4', 'letter', 'legal', 'custom'].includes(s.paper)) s.paper = 'a4'
  if (!['sans', 'serif', 'mono', 'narrow', 'hand', 'deva'].includes(s.font)) s.font = 'sans'
  if (!['none', 'solid', 'dashed', 'scissors', 'ticks'].includes(s.cut)) s.cut = 'dashed'
  if (s.sides !== 1 && s.sides !== 2) s.sides = 2
  return s
}

export const PAPERS: Record<Exclude<Paper, 'custom'>, { w: number; h: number }> = {
  a4: { w: 210, h: 297 },
  letter: { w: 215.9, h: 279.4 },
  legal: { w: 215.9, h: 355.6 }
}

export function paperSize(s: Settings): { W: number; H: number } {
  const p = s.paper === 'custom' ? { w: s.pw, h: s.ph } : PAPERS[s.paper]
  const a = Math.min(p.w, p.h), b = Math.max(p.w, p.h)
  return s.land ? { W: b, H: a } : { W: a, H: b }
}

export type Box = { x: number; y: number; w: number; h: number }
export type Geo = {
  W: number; H: number
  cols: number; rows: number; cw: number; ch: number
  /** cells in reading order (the order text fills them) */
  cells: Box[]
  /** inner text box size of one chit */
  iw: number; ih: number
  err: '' | 'margins' | 'cells' | 'padW' | 'padH'
}

/** The grid of chits on the front of a sheet. */
export function makeGeo(s: Settings, numsMm = 0): Geo {
  const { W, H } = paperSize(s)
  const aw = W - 2 * s.margin, ah = H - 2 * s.margin
  let cols: number, rows: number, cw: number, ch: number
  let err: Geo['err'] = ''
  if (aw <= 5 || ah <= 5) {
    err = 'margins'
    cols = rows = 1; cw = Math.max(5, aw); ch = Math.max(5, ah)
  } else if (s.gridBy === 'size') {
    cw = Math.min(s.cw, aw); ch = Math.min(s.ch, ah)
    cols = Math.max(1, Math.floor((aw + s.gx) / (cw + s.gx)))
    rows = Math.max(1, Math.floor((ah + s.gy) / (ch + s.gy)))
  } else {
    cols = s.cols; rows = s.rows
    cw = (aw - (cols - 1) * s.gx) / cols
    ch = (ah - (rows - 1) * s.gy) / rows
    if (cw < 5 || ch < 5) { err = 'cells'; cw = Math.max(5, cw); ch = Math.max(5, ch) }
  }
  // centre the grid in the printable area (matters when chits have a fixed size)
  const gw = cols * cw + (cols - 1) * s.gx, gh = rows * ch + (rows - 1) * s.gy
  const x0 = (W - gw) / 2, y0 = (H - gh) / 2
  const cells: Box[] = []
  const at = (r: number, c: number) => ({ x: x0 + c * (cw + s.gx), y: y0 + r * (ch + s.gy), w: cw, h: ch })
  if (s.read === 'cols') { for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) cells.push(at(r, c)) }
  else { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(at(r, c)) }
  const iw = cw - 2 * s.pad, ih = ch - 2 * s.pad - numsMm
  if (!err && iw < 3) err = 'padW'
  if (!err && ih < 3) err = 'padH'
  return { W, H, cols, rows, cw, ch, cells, iw: Math.max(3, iw), ih: Math.max(3, ih), err }
}

/** One chit face to fill: which sheet, which cell (reading order), which side. */
export type Slot = { sheet: number; cell: number; side: Side }

/** Number of faces per sheet (both sides counted). */
export const perSheet = (s: Settings, n: number) => (s.sides === 2 ? 2 * n : n)

/** The k-th face text flows into. */
export function slotAt(k: number, s: Settings, n: number): Slot {
  if (s.sides === 1) return { sheet: Math.floor(k / n), cell: k % n, side: 'f' }
  const per = 2 * n
  const sheet = Math.floor(k / per), i = k % per
  if (s.order === 'pair') return { sheet, cell: Math.floor(i / 2), side: i % 2 ? 'b' : 'f' }
  return { sheet, cell: i % n, side: i < n ? 'f' : 'b' }
}

/**
 * Turning the sheet over: around an up-down axis (left and right swap) or around a left-right axis (top and bottom
 * swap). A printer set to flip on the long edge turns a portrait sheet like a book page and a landscape sheet like a
 * calendar; short edge is the other way round.
 */
export const mirrorsAcross = (s: Settings) => (s.flip === 'long') !== s.land

/** Where the back of a chit sits on the back sheet, as the printer prints it. */
export function backBox(b: Box, s: Settings, W: number, H: number): Box {
  let x = b.x, y = b.y
  if (mirrorsAcross(s)) x = W - b.x - b.w
  else y = H - b.y - b.h
  if (s.rot) { x = W - x - b.w; y = H - y - b.h }
  return { x, y, w: b.w, h: b.h }
}

/** Cut guide drawing parts, in mm. */
export type Guide =
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; dash: boolean }
  | { k: 'scissors'; x: number; y: number; rot: number }

/** Guides for one sheet side. `boxes` are the chit boxes as printed on that side. */
export function guides(style: Cut, boxes: Box[], W: number, H: number, margin: number): Guide[] {
  if (style === 'none' || !boxes.length) return []
  const out: Guide[] = []
  const xs = new Set<number>(), ys = new Set<number>()
  const r = (v: number) => Math.round(v * 100) / 100
  for (const b of boxes) { xs.add(r(b.x)); xs.add(r(b.x + b.w)); ys.add(r(b.y)); ys.add(r(b.y + b.h)) }
  if (style === 'ticks') {
    // short marks in the page margin, in line with every chit edge: lay a ruler across opposite ticks
    const len = Math.max(1.5, Math.min(5, margin - 1))
    const top = Math.min(...boxes.map((b) => b.y)), bot = Math.max(...boxes.map((b) => b.y + b.h))
    const lef = Math.min(...boxes.map((b) => b.x)), rig = Math.max(...boxes.map((b) => b.x + b.w))
    for (const x of xs) {
      out.push({ k: 'line', x1: x, y1: Math.max(0, top - 1 - len), x2: x, y2: top - 1, dash: false })
      out.push({ k: 'line', x1: x, y1: bot + 1, x2: x, y2: Math.min(H, bot + 1 + len), dash: false })
    }
    for (const y of ys) {
      out.push({ k: 'line', x1: Math.max(0, lef - 1 - len), y1: y, x2: lef - 1, y2: y, dash: false })
      out.push({ k: 'line', x1: rig + 1, y1: y, x2: Math.min(W, rig + 1 + len), y2: y, dash: false })
    }
    return out
  }
  const dash = style !== 'solid'
  for (const b of boxes) {
    out.push({ k: 'line', x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y, dash })
    out.push({ k: 'line', x1: b.x, y1: b.y + b.h, x2: b.x + b.w, y2: b.y + b.h, dash })
    out.push({ k: 'line', x1: b.x, y1: b.y, x2: b.x, y2: b.y + b.h, dash })
    out.push({ k: 'line', x1: b.x + b.w, y1: b.y, x2: b.x + b.w, y2: b.y + b.h, dash })
  }
  if (style === 'scissors') {
    // one pair of scissors at the start of every row line and every column line, out in the margin
    const top = Math.min(...boxes.map((b) => b.y)), lef = Math.min(...boxes.map((b) => b.x))
    for (const y of ys) out.push({ k: 'scissors', x: Math.max(1.5, lef - 2.2), y, rot: 0 })
    for (const x of xs) out.push({ k: 'scissors', x, y: Math.max(1.5, top - 2.2), rot: 90 })
  }
  return out
}

export const mmPx = (mm: number, dpi = 96) => (mm / 25.4) * dpi

/** Font stacks. Every stack ends in a Devanagari face so Hindi notes never fall back to boxes. */
export const FONTS: Record<FontId, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, "Noto Sans Devanagari", "Nirmala UI", sans-serif',
  serif: 'Georgia, "Times New Roman", "Noto Serif Devanagari", "Noto Sans Devanagari", serif',
  mono: 'ui-monospace, Menlo, Consolas, "Courier New", "Noto Sans Devanagari", monospace',
  narrow: '"Roboto Condensed", "Arial Narrow", "Noto Sans Devanagari", sans-serif',
  hand: 'Kalam, "Segoe Print", "Comic Sans MS", "Noto Sans Devanagari", cursive',
  deva: '"Noto Sans Devanagari", "Nirmala UI", Mangal, "Kohinoor Devanagari", sans-serif'
}

/** Webfonts the typefaces above use (loaded only when Parchi opens). */
export const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Kalam:wght@400;700&family=Noto+Sans+Devanagari:wght@400;700&family=Noto+Serif+Devanagari:wght@400;700&family=Roboto+Condensed:ital,wght@0,400;0,700;1,400&display=swap'
