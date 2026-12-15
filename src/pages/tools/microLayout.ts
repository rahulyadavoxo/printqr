/**
 * Micro Maker: the pure parts (no DOM), so they can be tested on their own.
 * Sizes are in millimetres unless a name says px.
 */

export const A4 = { w: 210, h: 297 }
export type Orient = 'auto' | 'portrait' | 'landscape'
export type Box = { x: number; y: number; w: number; h: number }
export type Grid = { landscape: boolean; rows: number; cols: number; W: number; H: number; cellW: number; cellH: number; cells: Box[] }

/**
 * Rows x cols for `n` pieces on an A4 sheet. Picks the split (and, on auto, the sheet direction) where a page of
 * `aspect` (height / width) comes out biggest. Cells go left to right, then top to bottom.
 */
export function gridFor(n: number, orient: Orient, aspect: number, margin: number, gap: number): Grid {
  const dirs = orient === 'auto' ? [false, true] : [orient === 'landscape']
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : Math.SQRT2
  let best: (Grid & { area: number }) | null = null
  for (const landscape of dirs) {
    const W = landscape ? A4.h : A4.w
    const H = landscape ? A4.w : A4.h
    for (let cols = 1; cols <= n; cols++) {
      if (n % cols) continue
      const rows = n / cols
      const cellW = (W - 2 * margin - (cols - 1) * gap) / cols
      const cellH = (H - 2 * margin - (rows - 1) * gap) / rows
      if (cellW <= 0 || cellH <= 0) continue
      const s = Math.min(cellW, cellH / a)
      const area = s * s * a
      // ties: keep the earlier (portrait first, fewer columns first)
      if (!best || area > best.area + 1e-6) best = { landscape, rows, cols, W, H, cellW, cellH, cells: [], area }
    }
  }
  if (!best) {
    // margins/gaps too big for this many pieces: fall back to no gap, no margin
    return gridFor(n, orient, a, 0, 0)
  }
  const cells: Box[] = []
  for (let r = 0; r < best.rows; r++) {
    for (let c = 0; c < best.cols; c++) {
      cells.push({ x: margin + c * (best.cellW + gap), y: margin + r * (best.cellH + gap), w: best.cellW, h: best.cellH })
    }
  }
  const { area: _a, ...g } = best
  void _a
  return { ...g, cells }
}

/** Grid for text mode: the content box split into cols x rows pieces, with the sheet direction given. */
export function textGrid(cols: number, rows: number, landscape: boolean, margin: number, gap: number): Grid {
  const W = landscape ? A4.h : A4.w
  const H = landscape ? A4.w : A4.h
  const cellW = Math.max(1, (W - 2 * margin - (cols - 1) * gap) / cols)
  const cellH = Math.max(1, (H - 2 * margin - (rows - 1) * gap) / rows)
  const cells: Box[] = []
  // text runs down the first column, then the next (like a newspaper), so cells go column by column
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) cells.push({ x: margin + c * (cellW + gap), y: margin + r * (cellH + gap), w: cellW, h: cellH })
  return { landscape, rows, cols, W, H, cellW, cellH, cells }
}

/** Dashed cut lines in the middle of each gap (between pieces only), as [x1, y1, x2, y2] in mm. */
export function cutLines(g: Grid, gap: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = []
  const x0 = g.cells[0]?.x ?? 0
  const y0 = g.cells[0]?.y ?? 0
  const x1 = x0 + g.cols * g.cellW + (g.cols - 1) * gap
  const y1 = y0 + g.rows * g.cellH + (g.rows - 1) * gap
  for (let c = 1; c < g.cols; c++) { const x = x0 + c * (g.cellW + gap) - gap / 2; out.push([x, y0, x, y1]) }
  for (let r = 1; r < g.rows; r++) { const y = y0 + r * (g.cellH + gap) - gap / 2; out.push([x0, y, x1, y]) }
  return out
}

/** Picture inside a cell, kept in proportion and centred. */
export function fitBox(sw: number, sh: number, cell: Box): Box {
  const s = Math.min(cell.w / sw, cell.h / sh)
  const w = sw * s, h = sh * s
  return { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h }
}

/**
 * Bounding box of the ink on a page, from its brightness values (0 dark .. 255 white).
 * `sens` 1..100: higher counts lighter greys as ink. A row or column needs a few ink pixels so dust is ignored.
 * `pad` is extra space around the ink as a share of the page side. Returns null for a blank page.
 */
export function inkBox(lum: Uint8Array | Uint8ClampedArray, w: number, h: number, sens: number, pad: number): Box | null {
  const thr = 255 - Math.max(8, Math.min(120, 8 + sens * 1.6))
  const rows = new Uint32Array(h)
  const cols = new Uint32Array(w)
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) if (lum[o + x] < thr) { rows[y]++; cols[x]++ }
  }
  const needR = Math.max(2, Math.round(w * 0.004))
  const needC = Math.max(2, Math.round(h * 0.004))
  let top = 0, bot = h - 1, lef = 0, rig = w - 1
  while (top < h && rows[top] < needR) top++
  if (top >= h) return null
  while (bot > top && rows[bot] < needR) bot--
  while (lef < w && cols[lef] < needC) lef++
  if (lef >= w) return null
  while (rig > lef && cols[rig] < needC) rig--
  const px = Math.round(pad * w), py = Math.round(pad * h)
  const x = Math.max(0, lef - px), y = Math.max(0, top - py)
  const X = Math.min(w, rig + 1 + px), Y = Math.min(h, bot + 1 + py)
  return { x, y, w: X - x, h: Y - y }
}

/**
 * Brightness curve that makes faint text print dark: light paper goes white, greys go darker, and the curve gets
 * steeper with strength (0..1) until it is nearly a black/white threshold.
 */
export function darkenLut(strength: number): Uint8Array {
  const s = Math.max(0, Math.min(1, strength))
  const paper = 230 - 30 * s
  const ink = Math.min(paper - 8, paper - (paper - 20) * Math.pow(1 - s, 1.5))
  const g = 1 + 0.5 * s
  const lut = new Uint8Array(256)
  for (let l = 0; l < 256; l++) {
    const v = Math.max(0, Math.min(1, (l - ink) / (paper - ink)))
    lut[l] = Math.round(Math.pow(v, g) * 255)
  }
  return lut
}

/** Splits into characters a reader sees as one (keeps Hindi matras and conjuncts together). */
export function graphemes(s: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter
  if (Seg) return [...new Seg(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment)
  return Array.from(s)
}

/**
 * Word-wraps text to `width` using `measure` (any unit, same as width). A blank line in the text stays a blank line.
 * A word longer than the width is broken between characters.
 */
export function wrapText(text: string, width: number, measure: (s: string) => number): string[] {
  const out: string[] = []
  const paras = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
  for (const para of paras) {
    const p = para.replace(/\s+$/, '')
    if (!p) { out.push(''); continue }
    const words = p.split(/(\s+)/).filter((x) => x.length)
    let line = ''
    const push = () => { out.push(line); line = '' }
    for (const wd of words) {
      if (/^\s+$/.test(wd)) { if (line) line += ' '; continue }
      const tryLine = line + wd
      if (measure(tryLine) <= width) { line = tryLine; continue }
      if (line.trim()) { line = line.replace(/\s+$/, ''); push() }
      if (measure(wd) <= width) { line = wd; continue }
      // break a long word
      for (const ch of graphemes(wd)) {
        if (line && measure(line + ch) > width) push()
        line += ch
      }
    }
    if (line.trim() || !out.length) out.push(line.replace(/\s+$/, ''))
  }
  // drop blank lines at the very end
  while (out.length && !out[out.length - 1]) out.pop()
  return out
}

/** Lines into pieces of `perCell` lines; returns pages of pieces (cellsPerPage each, the last may be short). */
export function paginate(lines: string[], perCell: number, cellsPerPage: number): string[][][] {
  const pc = Math.max(1, perCell)
  const cells: string[][] = []
  for (let i = 0; i < lines.length; i += pc) {
    const chunk = lines.slice(i, i + pc)
    // a piece should not start with blank lines
    while (chunk.length && !chunk[0] && cells.length) chunk.shift()
    if (chunk.length) cells.push(chunk)
  }
  const pages: string[][][] = []
  for (let i = 0; i < cells.length; i += cellsPerPage) pages.push(cells.slice(i, i + cellsPerPage))
  return pages
}

export const mmToPx = (mm: number, dpi: number) => (mm / 25.4) * dpi
export const PT_PER_MM = 72 / 25.4
