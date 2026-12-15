/**
 * Micro Maker (micro xerox): many PDF pages or photos shrunk onto one A4 sheet (4, 8, 16 or 32 per sheet), or pasted
 * text laid out in tiny columns. White margins can be cut, faint text darkened, cut lines drawn. All in the browser.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { takeToolFile } from '../../lib/editHandoff'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import Icon from '../../components/Icon'
import { useI18n } from '../../lib/i18n'
import { openPdf } from '../../lib/pdf'
import { download, printPages } from '../editor/io'
import { Box, Grid, Orient, cutLines, darkenLut, fitBox, gridFor, inkBox, mmToPx, paginate, textGrid, wrapText } from './microLayout'

type Item = { id: string; name: string; kind: 'pdf' | 'img'; file: File; pages: number; doc?: PDFDocumentProxy; aspect: number }
type Unit = { item: Item; page: number }
type Mode = 'files' | 'text'
type FileOpts = { perSheet: number; orient: Orient; crop: boolean; sens: number; pad: number; bw: boolean; darken: boolean; strength: number; cut: boolean; gap: number; margin: number }
type TextOpts = { size: number; cols: number; rows: number; spacing: number; bold: boolean; landscape: boolean; cut: boolean; gap: number; margin: number }

const PER_SHEET = [4, 8, 16, 32]
const PREVIEW_DPI = 150
const OUT_DPI = 300
/** Text is laid out once at this DPI so the preview and the PDF break lines in the same places. */
const TEXT_DPI = 300
const FONT_STACK = 'Roboto, Arial, "Noto Sans", "Noto Sans Devanagari", "Nirmala UI", Mangal, "Kohinoor Devanagari", sans-serif'

let uid = 0
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
const isImg = (f: File) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(f.name)

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), type, q))

const tick = () => new Promise((r) => setTimeout(r, 0))

/* ------------------------------------------------------------------ rendering */

type Src = { c: HTMLCanvasElement; box: Box }

/** Draws one source page big enough for a cell of cw x ch px (more when margins will be cut), then finds the ink. */
async function renderUnit(u: Unit, cw: number, ch: number, o: FileOpts): Promise<Src | null> {
  const over = o.crop ? 1.7 : 1.05
  const maxPx = 14e6
  const c = document.createElement('canvas')
  const g = c.getContext('2d', { willReadFrequently: true })!
  if (u.item.kind === 'pdf' && u.item.doc) {
    const page = await u.item.doc.getPage(u.page)
    const vp1 = page.getViewport({ scale: 1 })
    let s = Math.max(cw / vp1.width, ch / vp1.height) * over
    s = Math.min(s, 8, Math.sqrt(maxPx / (vp1.width * vp1.height)))
    const vp = page.getViewport({ scale: s })
    c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height))
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: g, viewport: vp }).promise
    page.cleanup()
  } else {
    const bmp = await createImageBitmap(u.item.file)
    try {
      let s = Math.min(1, Math.max(cw / bmp.width, ch / bmp.height) * over)
      s = Math.min(s, Math.sqrt(maxPx / (bmp.width * bmp.height)))
      c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s))
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      g.imageSmoothingQuality = 'high'
      g.drawImage(bmp, 0, 0, c.width, c.height)
    } finally { bmp.close() }
  }
  let box: Box = { x: 0, y: 0, w: c.width, h: c.height }
  if (o.crop) {
    // find the ink on a small copy (fast), then map back
    const k = Math.min(1, 600 / Math.max(c.width, c.height))
    const sw = Math.max(1, Math.round(c.width * k)), sh = Math.max(1, Math.round(c.height * k))
    const t = document.createElement('canvas')
    t.width = sw; t.height = sh
    const tg = t.getContext('2d', { willReadFrequently: true })!
    tg.drawImage(c, 0, 0, sw, sh)
    const d = tg.getImageData(0, 0, sw, sh).data
    const lum = new Uint8Array(sw * sh)
    for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    t.width = t.height = 0
    const b = inkBox(lum, sw, sh, o.sens, o.pad / 100)
    if (!b) return { c, box } // blank page: keep it whole
    box = { x: Math.floor(b.x / k), y: Math.floor(b.y / k), w: Math.min(c.width, Math.ceil(b.w / k)), h: Math.min(c.height, Math.ceil(b.h / k)) }
    box.w = Math.min(box.w, c.width - box.x); box.h = Math.min(box.h, c.height - box.y)
  }
  return { c, box }
}

function drawCuts(g: CanvasRenderingContext2D, grid: Grid, gap: number, dpi: number) {
  const p = (v: number) => mmToPx(v, dpi)
  g.save()
  g.strokeStyle = '#7a7a7a'
  g.lineWidth = Math.max(1, p(0.18))
  g.setLineDash([p(1.6), p(1.1)])
  g.beginPath()
  for (const [x1, y1, x2, y2] of cutLines(grid, gap)) { g.moveTo(p(x1), p(y1)); g.lineTo(p(x2), p(y2)) }
  g.stroke()
  g.restore()
}

function sheetCanvas(grid: Grid, dpi: number, into?: HTMLCanvasElement) {
  const c = into || document.createElement('canvas')
  c.width = Math.round(mmToPx(grid.W, dpi)); c.height = Math.round(mmToPx(grid.H, dpi))
  const g = c.getContext('2d', { willReadFrequently: false })!
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  return { c, g }
}

/** Identity table: plain black and white (grey shades kept). */
const GRAY = Uint8Array.from({ length: 256 }, (_, i) => i)

/** One A4 sheet of pages. `alive` stops early when the settings changed meanwhile. */
async function composeFiles(units: Unit[], grid: Grid, o: FileOpts, dpi: number, alive: () => boolean, into?: HTMLCanvasElement) {
  const { c, g } = sheetCanvas(grid, dpi, into)
  const lut = o.darken ? darkenLut(o.strength / 100) : o.bw ? GRAY : null
  const cell = document.createElement('canvas')
  const cg = cell.getContext('2d', { willReadFrequently: !!lut })!
  for (let i = 0; i < units.length && i < grid.cells.length; i++) {
    if (!alive()) break
    const box = grid.cells[i]
    const cw = Math.max(1, Math.round(mmToPx(box.w, dpi))), ch = Math.max(1, Math.round(mmToPx(box.h, dpi)))
    const src = await renderUnit(units[i], cw, ch, o)
    if (!src || !alive()) { if (src) src.c.width = src.c.height = 0; break }
    const f = fitBox(src.box.w, src.box.h, { x: 0, y: 0, w: cw, h: ch })
    cell.width = cw; cell.height = ch
    cg.fillStyle = '#fff'; cg.fillRect(0, 0, cw, ch)
    cg.imageSmoothingQuality = 'high'
    cg.drawImage(src.c, src.box.x, src.box.y, src.box.w, src.box.h, f.x, f.y, f.w, f.h)
    src.c.width = src.c.height = 0
    if (lut) {
      const d = cg.getImageData(0, 0, cw, ch)
      const p = d.data
      for (let k = 0; k < p.length; k += 4) {
        const v = lut[(p[k] * 77 + p[k + 1] * 150 + p[k + 2] * 29) >> 8]
        p[k] = p[k + 1] = p[k + 2] = v
      }
      cg.putImageData(d, 0, 0)
    }
    g.drawImage(cell, Math.round(mmToPx(box.x, dpi)), Math.round(mmToPx(box.y, dpi)))
    await tick()
  }
  cell.width = cell.height = 0
  if (o.cut) drawCuts(g, grid, o.gap, dpi)
  return c
}

const textFont = (o: TextOpts, scale = 1) => `${o.bold ? 600 : 400} ${((o.size / 72) * TEXT_DPI * scale).toFixed(2)}px ${FONT_STACK}`

type TextLayout = { grid: Grid; pages: string[][][]; lineH: number }

function layoutText(text: string, o: TextOpts): TextLayout {
  const grid = textGrid(o.cols, o.rows, o.landscape, o.margin, o.gap)
  const m = document.createElement('canvas').getContext('2d')!
  m.font = textFont(o)
  const fontPx = (o.size / 72) * TEXT_DPI
  const lineH = fontPx * o.spacing
  const cellW = mmToPx(grid.cellW, TEXT_DPI)
  const cellH = mmToPx(grid.cellH, TEXT_DPI)
  const lines = wrapText(text, cellW, (s) => m.measureText(s).width)
  const perCell = Math.max(1, Math.floor(cellH / lineH))
  return { grid, pages: paginate(lines, perCell, grid.cells.length), lineH }
}

function composeText(lay: TextLayout, page: number, o: TextOpts, dpi: number, into?: HTMLCanvasElement) {
  const { c, g } = sheetCanvas(lay.grid, dpi, into)
  const k = dpi / TEXT_DPI
  g.fillStyle = '#000'
  g.textBaseline = 'top'
  g.font = textFont(o, k)
  const cells = lay.pages[page] || []
  cells.forEach((lines, i) => {
    const b = lay.grid.cells[i]
    const x = mmToPx(b.x, dpi), y = mmToPx(b.y, dpi)
    lines.forEach((ln, j) => { if (ln) g.fillText(ln, x, y + j * lay.lineH * k) })
  })
  if (o.cut) drawCuts(g, lay.grid, o.gap, dpi)
  return c
}

/* ------------------------------------------------------------------ small UI parts */

function Toggle({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <label className="qp-tg">
      <span>{label}</span>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  )
}

function Range({ label, value, min, max, step = 1, set, show }: { label: string; value: number; min: number; max: number; step?: number; set: (v: number) => void; show: string }) {
  return (
    <label className="field mm-range">
      <span>{label} <b>{show}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
    </label>
  )
}

/* ------------------------------------------------------------------ Micro Maker */

export default function Micro({ onBack }: { onBack: () => void }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<Mode>('files')
  const [items, setItems] = useState<Item[]>([])
  const [fo, setFo] = useState<FileOpts>({ perSheet: 8, orient: 'auto', crop: true, sens: 30, pad: 2, bw: true, darken: false, strength: 50, cut: true, gap: 2, margin: 5 })
  const [text, setText] = useState('')
  const [to, setTo] = useState<TextOpts>({ size: 5, cols: 4, rows: 1, spacing: 1.25, bold: false, landscape: false, cut: true, gap: 3, margin: 5 })
  const [sheet, setSheet] = useState(0)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [drawing, setDrawing] = useState(false)
  const view = useRef<HTMLCanvasElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const itemsRef = useRef<Item[]>([])
  itemsRef.current = items

  // close every open PDF when leaving
  useEffect(() => () => { itemsRef.current.forEach((i) => void i.doc?.destroy()) }, [])

  const units = useMemo<Unit[]>(() => items.flatMap((item) => Array.from({ length: item.pages }, (_, k) => ({ item, page: k + 1 }))), [items])
  const aspect = items[0]?.aspect || Math.SQRT2
  const grid = useMemo(() => gridFor(fo.perSheet, fo.orient, aspect, fo.margin, fo.gap), [fo.perSheet, fo.orient, aspect, fo.margin, fo.gap])
  const lay = useMemo(() => (mode === 'text' && text.trim() ? layoutText(text, to) : null), [mode, text, to])
  const sheets = mode === 'files' ? Math.ceil(units.length / fo.perSheet) : lay?.pages.length || 0
  const cur = Math.min(sheet, Math.max(0, sheets - 1))
  useEffect(() => { if (sheet !== cur) setSheet(cur) }, [sheet, cur])

  // live preview of the current sheet
  const run = useRef(0)
  useEffect(() => {
    const c = view.current
    if (!c || !sheets) return
    const id = ++run.current
    const alive = () => run.current === id
    if (mode === 'text' && lay) { composeText(lay, cur, to, PREVIEW_DPI, c); return }
    if (mode !== 'files') return
    setDrawing(true)
    const timer = setTimeout(async () => {
      const off = document.createElement('canvas')
      try {
        await composeFiles(units.slice(cur * fo.perSheet, (cur + 1) * fo.perSheet), grid, fo, PREVIEW_DPI, alive, off)
        if (alive()) {
          c.width = off.width; c.height = off.height
          c.getContext('2d')!.drawImage(off, 0, 0)
        }
      } catch { if (alive()) setErr(t('mmFail')) } finally {
        off.width = off.height = 0
        if (alive()) setDrawing(false)
      }
    }, 220)
    return () => { clearTimeout(timer); run.current++ }
  }, [mode, units, grid, fo, cur, sheets, lay, to, t])

  const add = async (list: FileList | null) => {
    if (!list?.length) return
    setErr(''); setBusy(t('mmLoading'))
    const got: Item[] = []
    const bad: string[] = []
    for (const f of Array.from(list)) {
      try {
        if (isPdf(f)) {
          const doc = await openPdf(f)
          const p = await doc.getPage(1)
          const v = p.getViewport({ scale: 1 })
          p.cleanup()
          got.push({ id: `m${++uid}`, name: f.name, kind: 'pdf', file: f, pages: doc.numPages, doc, aspect: v.height / v.width })
        } else if (isImg(f)) {
          const b = await createImageBitmap(f)
          got.push({ id: `m${++uid}`, name: f.name, kind: 'img', file: f, pages: 1, aspect: b.height / b.width })
          b.close()
        } else bad.push(t('mmBadFile', { name: f.name }))
      } catch (e) {
        bad.push(t((e as Error)?.name === 'PasswordException' ? 'mmLocked' : 'mmBadFile', { name: f.name }))
      }
    }
    setItems((x) => [...x, ...got])
    setBusy('')
    if (bad.length) setErr(bad.join(' '))
  }
  // A file sent from the Orders viewer.
  useEffect(() => {
    const f = takeToolFile('micro')
    if (f) { const dt = new DataTransfer(); dt.items.add(f); void add(dt.files) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])


  const move = (i: number, d: -1 | 1) => setItems((x) => {
    const j = i + d
    if (j < 0 || j >= x.length) return x
    const y = [...x]; [y[i], y[j]] = [y[j], y[i]]; return y
  })
  const remove = (i: number) => setItems((x) => { void x[i]?.doc?.destroy(); return x.filter((_, k) => k !== i) })
  const clear = () => setItems((x) => { x.forEach((i) => void i.doc?.destroy()); return [] })

  /** Every sheet at print quality, one at a time; hands each one to `use` and frees it. */
  const eachSheet = async (use: (c: HTMLCanvasElement, i: number) => Promise<void>) => {
    for (let i = 0; i < sheets; i++) {
      setBusy(t('mmMaking', { i: i + 1, n: sheets }))
      await tick()
      const c = mode === 'files'
        ? await composeFiles(units.slice(i * fo.perSheet, (i + 1) * fo.perSheet), grid, fo, OUT_DPI, () => true)
        : composeText(lay!, i, to, OUT_DPI)
      await use(c, i)
      c.width = c.height = 0
    }
  }
  // text is pure black on white: PNG keeps tiny letters sharp; scanned pages are smaller as JPEG
  const enc = (c: HTMLCanvasElement) => (mode === 'text' ? toBlob(c, 'image/png') : toBlob(c, 'image/jpeg', 0.92))

  const makePdf = async () => {
    if (!sheets || busy) return
    setErr('')
    try {
      const { PDFDocument } = await import('pdf-lib')
      const pdf = await PDFDocument.create()
      const land = mode === 'files' ? grid.landscape : to.landscape
      const W = land ? 841.89 : 595.28, H = land ? 595.28 : 841.89
      await eachSheet(async (c) => {
        const bytes = new Uint8Array(await (await enc(c)).arrayBuffer())
        const img = mode === 'text' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
        pdf.addPage([W, H]).drawImage(img, { x: 0, y: 0, width: W, height: H })
      })
      const out = await pdf.save()
      download(new Blob([out], { type: 'application/pdf' }), `micro-${mode === 'text' ? 'notes' : fo.perSheet + 'up'}-${sheets}.pdf`)
    } catch { setErr(t('mmFail')) } finally { setBusy('') }
  }

  const print = async () => {
    if (!sheets || busy) return
    setErr('')
    const urls: string[] = []
    try {
      // the print flow puts each picture on a portrait page, so landscape sheets are turned to fill it
      const turn = mode === 'files' ? grid.landscape : to.landscape
      await eachSheet(async (c) => {
        if (!turn) { urls.push(URL.createObjectURL(await enc(c))); return }
        const r = document.createElement('canvas')
        r.width = c.height; r.height = c.width
        const g = r.getContext('2d')!
        g.translate(r.width, 0); g.rotate(Math.PI / 2); g.drawImage(c, 0, 0)
        try { urls.push(URL.createObjectURL(await enc(r))) } finally { r.width = r.height = 0 }
      })
      setBusy('')
      await printPages(urls, t('mmTitle'))
    } catch { urls.forEach((u) => URL.revokeObjectURL(u)); setErr(t('mmFail')) } finally { setBusy('') }
  }

  const upF = (p: Partial<FileOpts>) => setFo((o) => ({ ...o, ...p }))
  const upT = (p: Partial<TextOpts>) => setTo((o) => ({ ...o, ...p }))
  const mm = (v: number) => t('mmMmVal', { v })
  const land = mode === 'files' ? grid.landscape : to.landscape

  const seg = <T extends string | number | boolean>(val: T, opts: { v: T; l: string }[], set: (v: T) => void, label: string) => (
    <div className="seg" role="radiogroup" aria-label={label}>
      {opts.map((x) => (
        <button key={String(x.v)} type="button" role="radio" aria-checked={val === x.v} className={val === x.v ? 'on' : ''} onClick={() => set(x.v)}>{x.l}</button>
      ))}
    </div>
  )

  return (
    <section className="tools mm">
      <button type="button" className="btn ghost small rz-back" onClick={onBack}><Icon name="back" size={18} /> {t('rzBack')}</button>
      <div className="mm-wrap">
        <div className="mm-ctl">
          <div className="card">
            <h2 className="rz-h">{t('mmTitle')}</h2>
            <p className="muted rz-lead">{t('mmLead')}</p>
            <div className="seg mm-mode" role="tablist">
              <button type="button" role="tab" aria-selected={mode === 'files'} className={mode === 'files' ? 'on' : ''} onClick={() => setMode('files')}><Icon name="file" size={16} /> {t('mmModeFiles')}</button>
              <button type="button" role="tab" aria-selected={mode === 'text'} className={mode === 'text' ? 'on' : ''} onClick={() => setMode('text')}><Icon name="type" size={16} /> {t('mmModeText')}</button>
            </div>

            {mode === 'files' ? (
              <>
                {!items.length ? (
                  <button type="button" className="ed-big primary mm-add" onClick={() => picker.current?.click()} disabled={!!busy}>
                    <Icon name="upload" size={28} /><strong>{t('mmAdd')}</strong><small>{t('mmAddHint')}</small>
                  </button>
                ) : (
                  <>
                    <ul className="mm-list">
                      {items.map((it, i) => (
                        <li key={it.id}>
                          <Icon name={it.kind === 'pdf' ? 'file' : 'image'} size={18} />
                          <span className="mm-name"><b>{it.name}</b><small>{it.kind === 'pdf' ? t('mmPagesN', { n: it.pages }) : t('mmPhoto')}</small></span>
                          <button type="button" className="icon-btn mm-ib" aria-label={t('mmUp')} title={t('mmUp')} disabled={i === 0} onClick={() => move(i, -1)}><Icon name="chevr" size={18} className="mm-up" /></button>
                          <button type="button" className="icon-btn mm-ib" aria-label={t('mmDown')} title={t('mmDown')} disabled={i === items.length - 1} onClick={() => move(i, 1)}><Icon name="chevr" size={18} className="mm-down" /></button>
                          <button type="button" className="icon-btn mm-ib" aria-label={t('mmRemove')} title={t('mmRemove')} onClick={() => remove(i)}><Icon name="trash" size={18} /></button>
                        </li>
                      ))}
                    </ul>
                    <div className="mm-row">
                      <button type="button" className="btn small" onClick={() => picker.current?.click()} disabled={!!busy}><Icon name="plus" size={16} /> {t('mmAddMore')}</button>
                      <button type="button" className="btn ghost small" onClick={clear} disabled={!!busy}>{t('mmClear')}</button>
                      <small className="muted">{t('mmPagesN', { n: units.length })}</small>
                    </div>
                  </>
                )}

                <div className="qp-sec">
                  <h4>{t('mmPerSheet')}</h4>
                  {seg(fo.perSheet, PER_SHEET.map((n) => ({ v: n, l: String(n) })), (v) => { upF({ perSheet: v }); setSheet(0) }, t('mmPerSheet'))}
                  <h4>{t('mmOrient')}</h4>
                  {seg(fo.orient, [{ v: 'auto', l: t('mmAuto') }, { v: 'portrait', l: t('mmPortrait') }, { v: 'landscape', l: t('mmLandscape') }] as { v: Orient; l: string }[], (v) => upF({ orient: v }), t('mmOrient'))}
                  {fo.perSheet >= 16 && <small className="hint mm-hint">{t('mmTinyHint')}</small>}
                </div>
                <div className="qp-sec">
                  <Toggle on={fo.crop} set={(v) => upF({ crop: v })} label={t('mmCrop')} />
                  {fo.crop && (
                    <>
                      <Range label={t('mmCropSens')} value={fo.sens} min={5} max={70} set={(v) => upF({ sens: v })} show={String(fo.sens)} />
                      <Range label={t('mmCropPad')} value={fo.pad} min={0} max={8} step={0.5} set={(v) => upF({ pad: v })} show={`${fo.pad}%`} />
                    </>
                  )}
                  <Toggle on={fo.bw || fo.darken} set={(v) => upF(v ? { bw: true } : { bw: false, darken: false })} label={t('mmBw')} />
                  <Toggle on={fo.darken} set={(v) => upF(v ? { darken: true, bw: true } : { darken: false })} label={t('mmDarken')} />
                  {fo.darken && <Range label={t('mmStrength')} value={fo.strength} min={10} max={100} step={5} set={(v) => upF({ strength: v })} show={`${fo.strength}%`} />}
                </div>
                <div className="qp-sec">
                  <Toggle on={fo.cut} set={(v) => upF({ cut: v })} label={t('mmCut')} />
                  <Range label={t('mmGap')} value={fo.gap} min={0} max={8} step={0.5} set={(v) => upF({ gap: v })} show={mm(fo.gap)} />
                  <Range label={t('mmMargin')} value={fo.margin} min={0} max={15} step={0.5} set={(v) => upF({ margin: v })} show={mm(fo.margin)} />
                </div>
              </>
            ) : (
              <>
                <label className="field mm-text">
                  <span>{t('mmText')}</span>
                  <textarea className="ed-textarea" rows={8} value={text} placeholder={t('mmTextPh')} onChange={(e) => setText(e.target.value)} />
                  <small className="hint">{t('mmChars', { n: text.length })}</small>
                </label>
                <div className="qp-sec">
                  <Range label={t('mmFont')} value={to.size} min={3} max={8} step={0.5} set={(v) => upT({ size: v })} show={t('mmPt', { v: to.size })} />
                  <Range label={t('mmSpacing')} value={to.spacing} min={1} max={1.6} step={0.05} set={(v) => upT({ spacing: v })} show={`${to.spacing.toFixed(2)}×`} />
                  <h4>{t('mmCols')}</h4>
                  {seg(to.cols, [1, 2, 3, 4, 5, 6].map((n) => ({ v: n, l: String(n) })), (v) => upT({ cols: v }), t('mmCols'))}
                  <h4>{t('mmRows')}</h4>
                  {seg(to.rows, [1, 2, 3, 4].map((n) => ({ v: n, l: String(n) })), (v) => upT({ rows: v }), t('mmRows'))}
                  <h4>{t('mmOrient')}</h4>
                  {seg(to.landscape, [{ v: false, l: t('mmPortrait') }, { v: true, l: t('mmLandscape') }], (v) => upT({ landscape: v }), t('mmOrient'))}
                  <Toggle on={to.bold} set={(v) => upT({ bold: v })} label={t('mmBold')} />
                </div>
                <div className="qp-sec">
                  <Toggle on={to.cut} set={(v) => upT({ cut: v })} label={t('mmCut')} />
                  <Range label={t('mmGap')} value={to.gap} min={0} max={8} step={0.5} set={(v) => upT({ gap: v })} show={mm(to.gap)} />
                  <Range label={t('mmMargin')} value={to.margin} min={0} max={15} step={0.5} set={(v) => upT({ margin: v })} show={mm(to.margin)} />
                </div>
              </>
            )}

            <div className="qp-acts">
              <p className="mm-count" role="status">
                <strong>{sheets === 1 ? t('mmSheet1') : t('mmSheets', { n: sheets })}</strong>
                {busy && <span className="muted"> · {busy}</span>}
              </p>
              <button type="button" className="btn primary" disabled={!sheets || !!busy} onClick={() => void makePdf()}>
                {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="download" size={18} />} {t('mmDownload')}
              </button>
              <button type="button" className="btn" disabled={!sheets || !!busy} onClick={() => void print()}><Icon name="printer" size={18} /> {t('mmPrint')}</button>
              {err && <p className="ed-warn" role="alert">{err}</p>}
              <p className="ed-privacy"><Icon name="shield" size={16} /> {t('mmPrivacy')}</p>
            </div>
          </div>
        </div>

        <div className="mm-stage" aria-label={t('mmPreview')}>
          {sheets ? (
            <>
              <div className={`mm-paper${land ? ' land' : ''}${drawing ? ' busy' : ''}`}>
                <canvas ref={view} className="mm-canvas" />
              </div>
              <div className="mm-nav">
                <button type="button" className="icon-btn" aria-label={t('mmPrev')} disabled={cur === 0} onClick={() => setSheet(cur - 1)}><Icon name="chevl" size={20} /></button>
                <span>{t('mmSheetOf', { i: cur + 1, n: sheets })}</span>
                <button type="button" className="icon-btn" aria-label={t('mmNext')} disabled={cur >= sheets - 1} onClick={() => setSheet(cur + 1)}><Icon name="chevr" size={20} /></button>
              </div>
            </>
          ) : (
            <div className={`mm-paper mm-empty${land ? ' land' : ''}`}>
              <Icon name={mode === 'files' ? 'file' : 'type'} size={32} />
              <p>{t(mode === 'files' ? 'mmEmpty' : 'mmEmptyText')}</p>
            </div>
          )}
        </div>
      </div>
      <input ref={picker} type="file" accept="application/pdf,.pdf,image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = '' }} />
    </section>
  )
}
