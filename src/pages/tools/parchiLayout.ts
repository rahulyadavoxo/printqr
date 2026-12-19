/**
 * Parchi: the pure parts (no DOM). Paper, the grid of chits, how a chit's front and back are placed for each way of
 * printing (duplex, fold, glue, one side), which chit face text goes to next, the cut guides, and the numbers shown
 * about a layout. Sizes are in millimetres unless a name says px.
 */

export type Paper = 'a4' | 'a5' | 'a3' | 'letter' | 'legal' | 'custom'
export type FontId = 'atk' | 'sans' | 'serif' | 'mono' | 'narrow' | 'hand' | 'deva'
export type Cut = 'none' | 'solid' | 'dashed' | 'scissors'
export type Side = 'f' | 'b'
/**
 * How the back of a chit gets onto paper.
 * duplex: the printer prints both sides of each sheet.
 * glue: all front pages print first, then all back pages; each pair is glued back to back.
 * fold: one side only; a chit's front and back sit side by side, the pair is cut as one strip and folded ink out.
 * single: fronts only.
 */
export type Bind = 'duplex' | 'fold' | 'glue' | 'single'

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
  margin: number // every edge, when m1
  m1: boolean // one margin for all four edges
  mt: number; mr: number; mb: number; ml: number // per edge, when !m1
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
  bind: Bind
  order: 'pair' | 'fronts'
  flip: 'long' | 'short'
  rot: boolean // turn the whole back page 180°
  turn: boolean // backs upside down, so a cut chit is read by turning it top over bottom
  cut: Cut
  ticks: boolean // marks in the page margin in line with every cut
  nums: boolean
  outline: boolean
  ink: boolean
  through: boolean
  shrink: Shrink
}

export const DEFAULTS: Settings = {
  paper: 'a4', pw: 210, ph: 297, land: false,
  gridBy: 'count', cols: 4, rows: 3, cw: 50, ch: 70,
  margin: 6, m1: true, mt: 6, mr: 6, mb: 6, ml: 6, gx: 4, gy: 4, pad: 2.5, read: 'rows',
  font: 'atk', size: 7, lh: 1.25, ls: 0, pgap: 0.35, align: 'left', hyph: false,
  bind: 'duplex', order: 'pair', flip: 'long', rot: false, turn: false,
  cut: 'dashed', ticks: false, nums: true, outline: true, ink: false, through: false,
  shrink: { sym: false, abbr: false, script: false, filler: false, vowels: false }
}

const PAPER_IDS: Paper[] = ['a4', 'a5', 'a3', 'letter', 'legal', 'custom']
const FONT_IDS: FontId[] = ['atk', 'sans', 'serif', 'mono', 'narrow', 'hand', 'deva']
const BINDS: Bind[] = ['duplex', 'fold', 'glue', 'single']

/** Fills gaps in settings read from storage or a file (older versions, hand edits) with defaults, and clamps numbers. */
export function cleanSettings(x: unknown): Settings {
  const raw = (x && typeof x === 'object' ? x : {}) as Partial<Settings> & { sides?: number; printSides?: string; cut?: string }
  const s = { ...DEFAULTS, ...raw } as Settings
  s.shrink = { ...DEFAULTS.shrink, ...(raw.shrink || {}) }
  // older saves: no font picked means the device sans; sides 1/2 became the way of printing; ticks were a cut style
  if (raw.font === undefined && Object.keys(raw).length) s.font = 'sans'
  if (!BINDS.includes(s.bind)) s.bind = raw.sides === 1 ? 'single' : 'duplex'
  if ((raw.cut as string) === 'ticks') { s.cut = 'none'; s.ticks = true }
  const num = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d
  }
  s.pw = num(s.pw, 210, 20, 1000); s.ph = num(s.ph, 297, 20, 1000)
  s.cols = Math.round(num(s.cols, 4, 1, 12)); s.rows = Math.round(num(s.rows, 3, 1, 16))
  s.cw = num(s.cw, 50, 10, 500); s.ch = num(s.ch, 70, 10, 800)
  s.margin = num(s.margin, 6, 0, 60)
  if (raw.m1 === undefined) { s.m1 = true; s.mt = s.mr = s.mb = s.ml = s.margin }
  s.mt = num(s.mt, s.margin, 0, 60); s.mr = num(s.mr, s.margin, 0, 60); s.mb = num(s.mb, s.margin, 0, 60); s.ml = num(s.ml, s.margin, 0, 60)
  s.gx = num(s.gx, 4, 0, 30); s.gy = num(s.gy, 4, 0, 30); s.pad = num(s.pad, 2.5, 0, 15)
  s.size = num(s.size, 7, 3, 18); s.lh = num(s.lh, 1.25, 0.9, 2.5); s.ls = num(s.ls, 0, -0.1, 0.3); s.pgap = num(s.pgap, 0.35, 0, 2)
  if (!PAPER_IDS.includes(s.paper)) s.paper = 'a4'
  if (!FONT_IDS.includes(s.font)) s.font = 'atk'
  if (!['none', 'solid', 'dashed', 'scissors'].includes(s.cut)) s.cut = 'dashed'
  s.m1 = !!s.m1; s.ticks = !!s.ticks; s.turn = !!s.turn; s.rot = !!s.rot
  delete (s as { sides?: number }).sides
  delete (s as { printSides?: string }).printSides
  return s
}

export const PAPERS: Record<Exclude<Paper, 'custom'>, { w: number; h: number }> = {
  a4: { w: 210, h: 297 },
  a5: { w: 148, h: 210 },
  a3: { w: 297, h: 420 },
  letter: { w: 215.9, h: 279.4 },
  legal: { w: 215.9, h: 355.6 }
}

export function paperSize(s: Settings): { W: number; H: number } {
  const p = s.paper === 'custom' ? { w: s.pw, h: s.ph } : PAPERS[s.paper]
  const a = Math.min(p.w, p.h), b = Math.max(p.w, p.h)
  return s.land ? { W: b, H: a } : { W: a, H: b }
}

/** Margins of the four edges. */
export function margins(s: Settings) {
  return s.m1 ? { t: s.margin, r: s.margin, b: s.margin, l: s.margin } : { t: s.mt, r: s.mr, b: s.mb, l: s.ml }
}

export type Box = { x: number; y: number; w: number; h: number }
export type Geo = {
  W: number; H: number
  cols: number; rows: number; cw: number; ch: number
  /** cells in reading order (the order text fills them) */
  cells: Box[]
  /** cells by [row][col] */
  grid: Box[][]
  /** the printable area inside the margins */
  area: Box
  /** inner text box size of one chit */
  iw: number; ih: number
  err: '' | 'margins' | 'cells' | 'padW' | 'padH'
}

/** The grid of cells on a page. */
export function makeGeo(s: Settings, numsMm = 0): Geo {
  const { W, H } = paperSize(s)
  const m = margins(s)
  const aw = W - m.l - m.r, ah = H - m.t - m.b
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
  const x0 = m.l + (aw - gw) / 2, y0 = m.t + (ah - gh) / 2
  const at = (r: number, c: number) => ({ x: x0 + c * (cw + s.gx), y: y0 + r * (ch + s.gy), w: cw, h: ch })
  const grid: Box[][] = []
  for (let r = 0; r < rows; r++) { const row: Box[] = []; for (let c = 0; c < cols; c++) row.push(at(r, c)); grid.push(row) }
  const cells: Box[] = []
  if (s.read === 'cols') { for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) cells.push(grid[r][c]) }
  else { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(grid[r][c]) }
  const iw = cw - 2 * s.pad, ih = ch - 2 * s.pad - numsMm
  if (!err && iw < 3) err = 'padW'
  if (!err && ih < 3) err = 'padH'
  return { W, H, cols, rows, cw, ch, cells, grid, area: { x: m.l, y: m.t, w: Math.max(0, aw), h: Math.max(0, ah) }, iw: Math.max(3, iw), ih: Math.max(3, ih), err }
}

/** True when chits have a back. */
export const twoSided = (s: Settings) => s.bind !== 'single'
/** True when backs print on their own page side (duplex or glue). */
export const backPages = (s: Settings) => s.bind === 'duplex' || s.bind === 'glue'

/**
 * Turning the sheet over: around an up-down axis (left and right swap) or around a left-right axis (top and bottom
 * swap). A printer set to flip on the long edge turns a portrait sheet like a book page and a landscape sheet like a
 * calendar; short edge is the other way round.
 */
export const mirrorsAcross = (s: Settings) => (s.flip === 'long') !== s.land

/** Backs printed upside down inside their chit, so a cut chit is read by turning it top over bottom. */
export const turnedBacks = (s: Settings) => s.turn && (s.bind === 'fold' || (backPages(s) && mirrorsAcross(s)))

/** Where the back of a chit sits on the back page, as the printer prints it. */
export function backBox(b: Box, s: Settings, W: number, H: number): Box {
  let x = b.x, y = b.y
  if (mirrorsAcross(s)) x = W - b.x - b.w
  else y = H - b.y - b.h
  if (s.rot) { x = W - x - b.w; y = H - y - b.h }
  return { x, y, w: b.w, h: b.h }
}

/** One chit on a sheet: where its front prints, where its back prints (and on which page side), and the outline cut. */
export type ChitPos = { front: Box; back: Box | null; backSide: Side; cut: Box; fold: { x: number; y1: number; y2: number } | null }

/**
 * Chits of one sheet, in the order text fills them. Back boxes of duplex/glue are given without the 180° page turn
 * (that turn is applied to the whole back layer).
 */
export function chitsOf(s: Settings, geo: Geo): ChitPos[] {
  if (s.bind === 'fold') {
    const pairs = Math.floor(geo.cols / 2)
    const out: ChitPos[] = []
    const one = (r: number, p: number): ChitPos => {
      const f = geo.grid[r][2 * p], b = geo.grid[r][2 * p + 1]
      return { front: f, back: b, backSide: 'f', cut: { x: f.x, y: f.y, w: b.x + b.w - f.x, h: f.h }, fold: { x: (f.x + f.w + b.x) / 2, y1: f.y, y2: f.y + f.h } }
    }
    if (s.read === 'cols') { for (let p = 0; p < pairs; p++) for (let r = 0; r < geo.rows; r++) out.push(one(r, p)) }
    else { for (let r = 0; r < geo.rows; r++) for (let p = 0; p < pairs; p++) out.push(one(r, p)) }
    return out
  }
  const noRot = { ...s, rot: false }
  return geo.cells.map((c) => ({
    front: c,
    back: backPages(s) ? backBox(c, noRot, geo.W, geo.H) : null,
    backSide: 'b' as Side,
    cut: c,
    fold: null
  }))
}

/** One chit face to fill: which sheet, which chit (fill order), which side. */
export type Slot = { sheet: number; cell: number; side: Side }

/** Number of faces per sheet (both sides counted). */
export const perSheet = (s: Settings, n: number) => (twoSided(s) ? 2 * n : n)

/** The k-th face text flows into. `n` is chits per sheet. */
export function slotAt(k: number, s: Settings, n: number): Slot {
  if (!twoSided(s)) return { sheet: Math.floor(k / n), cell: k % n, side: 'f' }
  const per = 2 * n
  const sheet = Math.floor(k / per), i = k % per
  if (s.order === 'pair') return { sheet, cell: Math.floor(i / 2), side: i % 2 ? 'b' : 'f' }
  return { sheet, cell: i % n, side: i < n ? 'f' : 'b' }
}

/** Sheets of paper used for `sheets` laid-out sheets (glue prints backs on separate paper). */
export const paperCount = (s: Settings, sheets: number) => (s.bind === 'glue' ? 2 * sheets : sheets)

/** A page that goes to the printer: which laid-out sheet and which side. */
export type PageRef = { sheet: number; side: Side }

/** Pages in printer order, for sheets [from, to] (0-based, inclusive). */
export function pageOrder(s: Settings, from: number, to: number, which: 'both' | 'fronts' | 'backs'): PageRef[] {
  const out: PageRef[] = []
  const fronts = which !== 'backs', backs = which !== 'fronts' && backPages(s)
  if (s.bind === 'glue') {
    if (fronts) for (let i = from; i <= to; i++) out.push({ sheet: i, side: 'f' })
    if (backs) for (let i = from; i <= to; i++) out.push({ sheet: i, side: 'b' })
    return out
  }
  for (let i = from; i <= to; i++) {
    if (fronts || !backPages(s)) out.push({ sheet: i, side: 'f' })
    if (backs) out.push({ sheet: i, side: 'b' })
  }
  return out
}

/** Cut guide drawing parts, in mm. `st` is how the line is drawn: a cut (solid or dashed) or a fold. */
export type Guide =
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; st: 'solid' | 'dash' | 'fold' }
  | { k: 'scissors'; x: number; y: number; rot: number }

const r2 = (v: number) => Math.round(v * 100) / 100

/** Guides for one page side. `boxes` are the cut outlines as printed on that side. */
export function guides(style: Cut, ticks: boolean, boxes: Box[], folds: { x: number; y1: number; y2: number }[], W: number, H: number): Guide[] {
  if (!boxes.length) return []
  const out: Guide[] = []
  const xs = new Set<number>(), ys = new Set<number>()
  for (const b of boxes) { xs.add(r2(b.x)); xs.add(r2(b.x + b.w)); ys.add(r2(b.y)); ys.add(r2(b.y + b.h)) }
  const top = Math.min(...boxes.map((b) => b.y)), bot = Math.max(...boxes.map((b) => b.y + b.h))
  const lef = Math.min(...boxes.map((b) => b.x)), rig = Math.max(...boxes.map((b) => b.x + b.w))
  if (style !== 'none') {
    const st = style === 'solid' ? 'solid' : 'dash'
    for (const b of boxes) {
      out.push({ k: 'line', x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y, st })
      out.push({ k: 'line', x1: b.x, y1: b.y + b.h, x2: b.x + b.w, y2: b.y + b.h, st })
      out.push({ k: 'line', x1: b.x, y1: b.y, x2: b.x, y2: b.y + b.h, st })
      out.push({ k: 'line', x1: b.x + b.w, y1: b.y, x2: b.x + b.w, y2: b.y + b.h, st })
    }
    if (style === 'scissors') {
      // one pair of scissors at the start of every row line and every column line, out in the margin
      for (const y of ys) out.push({ k: 'scissors', x: Math.max(1.5, lef - 2.2), y, rot: 0 })
      for (const x of xs) out.push({ k: 'scissors', x, y: Math.max(1.5, top - 2.2), rot: 90 })
    }
  }
  // fold lines are always shown: they are where the strip bends, not a cut
  for (const f of folds) out.push({ k: 'line', x1: f.x, y1: f.y1, x2: f.x, y2: f.y2, st: 'fold' })
  if (ticks) {
    // short marks in the page margin, in line with every cut: lay a ruler across opposite ticks
    const room = Math.min(top, lef, H - bot, W - rig)
    const len = Math.max(1.5, Math.min(4, room - 1.5))
    for (const x of xs) {
      if (top > 1.2) out.push({ k: 'line', x1: x, y1: Math.max(0, top - 1 - len), x2: x, y2: top - 1, st: 'solid' })
      if (H - bot > 1.2) out.push({ k: 'line', x1: x, y1: bot + 1, x2: x, y2: Math.min(H, bot + 1 + len), st: 'solid' })
    }
    for (const y of ys) {
      if (lef > 1.2) out.push({ k: 'line', x1: Math.max(0, lef - 1 - len), y1: y, x2: lef - 1, y2: y, st: 'solid' })
      if (W - rig > 1.2) out.push({ k: 'line', x1: rig + 1, y1: y, x2: Math.min(W, rig + 1 + len), y2: y, st: 'solid' })
    }
  }
  return out
}

/** Straight cuts right across a sheet to free every chit (a gutter costs two cuts; the paper edge costs none). */
export function cutsPerSheet(s: Settings, geo: Geo): number {
  const xs = new Set<number>(), ys = new Set<number>()
  for (const c of chitsOf(s, geo)) {
    const b = c.cut
    xs.add(r2(b.x)); xs.add(r2(b.x + b.w)); ys.add(r2(b.y)); ys.add(r2(b.y + b.h))
  }
  const edge = (v: number, max: number) => v < 0.05 || v > max - 0.05
  return [...xs].filter((x) => !edge(x, geo.W)).length + [...ys].filter((y) => !edge(y, geo.H)).length
}

/** Rough share of the em the lower-case letters take, per typeface (x-height / font size). */
const XH: Record<FontId, number> = { atk: 0.49, sans: 0.52, serif: 0.54, mono: 0.44, narrow: 0.53, hand: 0.46, deva: 0.54 }

/** How readable the chosen type is on paper. level: 0 easy … 4 too small. */
export function legibility(s: Settings): { level: 0 | 1 | 2 | 3 | 4; score: number; xh: number; crowd: boolean } {
  const xh = s.size * (25.4 / 72) * XH[s.font]
  const level = xh >= 1.55 ? 0 : xh >= 1.2 ? 1 : xh >= 0.95 ? 2 : xh >= 0.72 ? 3 : 4
  const crowd = s.lh < 1.1
  const score = Math.max(0.04, Math.min(1, (xh - 0.45) / 1.35 - (crowd ? (1.1 - s.lh) * 1.5 : 0)))
  return { level, score, xh, crowd }
}

/** One-tap layouts. Only the fields given change; everything else stays as the user set it. */
export type Preset = { id: string; s: Partial<Settings> }
export const PRESETS: Preset[] = [
  { id: 'eight', s: { paper: 'a4', land: false, gridBy: 'count', cols: 4, rows: 2, gx: 4, gy: 4, pad: 2.5, bind: 'duplex', size: 6.5, lh: 1.22, m1: true, margin: 7 } },
  { id: 'strips', s: { paper: 'a4', land: false, gridBy: 'count', cols: 4, rows: 1, gx: 5, gy: 0, pad: 2.5, bind: 'duplex', size: 7, lh: 1.25, m1: true, margin: 7 } },
  { id: 'micro', s: { paper: 'a4', land: false, gridBy: 'count', cols: 5, rows: 8, gx: 2.5, gy: 2.5, pad: 1.5, bind: 'duplex', size: 4.5, lh: 1.12, ls: -0.01, m1: true, margin: 6 } },
  { id: 'fold', s: { paper: 'a4', land: false, gridBy: 'count', cols: 4, rows: 3, gx: 3, gy: 4, pad: 2.5, bind: 'fold', size: 6, lh: 1.2, m1: true, margin: 7 } },
  { id: 'pen', s: { paper: 'a4', land: true, gridBy: 'count', cols: 2, rows: 12, gx: 4, gy: 2, pad: 1.5, bind: 'duplex', size: 5, lh: 1.15, ls: -0.01, m1: true, margin: 7 } },
  { id: 'palm', s: { paper: 'a4', land: true, gridBy: 'count', cols: 2, rows: 2, gx: 6, gy: 6, pad: 5, bind: 'duplex', size: 10, lh: 1.35, ls: 0, m1: true, margin: 8 } },
  { id: 'sticky', s: { paper: 'custom', pw: 76, ph: 76, land: false, gridBy: 'count', cols: 1, rows: 1, gx: 0, gy: 0, pad: 2, bind: 'single', size: 7, lh: 1.25, m1: true, margin: 4, ticks: false } },
  { id: 'bands', s: { paper: 'a4', land: false, gridBy: 'count', cols: 1, rows: 10, gx: 0, gy: 3, pad: 2, bind: 'single', size: 6, lh: 1.2, m1: true, margin: 7 } }
]

export const mmPx = (mm: number, dpi = 96) => (mm / 25.4) * dpi

/** Font stacks. Every stack has a Devanagari face so Hindi notes never fall back to boxes. */
export const FONTS: Record<FontId, string> = {
  atk: '"Atkinson Hyperlegible", "Noto Sans Devanagari", system-ui, sans-serif',
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, "Noto Sans Devanagari", "Nirmala UI", sans-serif',
  serif: '"Noto Serif", "Noto Serif Devanagari", Georgia, "Noto Sans Devanagari", serif',
  mono: '"Courier Prime", ui-monospace, Menlo, Consolas, "Noto Sans Devanagari", monospace',
  narrow: '"Roboto Condensed", "Arial Narrow", "Noto Sans Devanagari", sans-serif',
  hand: 'Kalam, "Segoe Print", "Comic Sans MS", "Noto Sans Devanagari", cursive',
  deva: '"Noto Sans Devanagari", "Noto Sans", "Nirmala UI", Mangal, "Kohinoor Devanagari", sans-serif'
}

/** Webfonts the typefaces above use (loaded only when Parchi opens). */
export const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400;1,700&family=Courier+Prime:ital,wght@0,400;0,700;1,400;1,700&family=Kalam:wght@400;700&family=Noto+Sans:ital,wght@0,400;0,700;1,400;1,700&family=Noto+Sans+Devanagari:wght@400;700&family=Noto+Serif:ital,wght@0,400;0,700;1,400;1,700&family=Noto+Serif+Devanagari:wght@400;700&family=Roboto+Condensed:ital,wght@0,400;0,700;1,400;1,700&display=swap'
