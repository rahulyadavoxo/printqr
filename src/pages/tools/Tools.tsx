/**
 * Tools tab: small daily helpers for the shop counter. Loaded as its own chunk.
 * Resizer: makes exam form photos and signatures in the size the form asks for (pixels + KB), all in the browser.
 * Micro Maker: 4-32 pages per A4 sheet or pasted text in tiny columns, for exam chits (Micro.tsx).
 * Parchi: notes flowed across a grid of two-sided chits whose backs line up after duplex printing (Parchi.tsx).
 */
import { PointerEvent as RPointerEvent, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../../components/Icon'
import { useI18n, Key } from '../../lib/i18n'
import { download } from '../editor/io'
import { TOOL_EVENT, pendingTool, takeToolFile } from '../../lib/editHandoff'

// Micro Maker loads only when opened (pdf.js and pdf-lib come with it).
const Micro = lazy(() => import('./Micro'))
const Parchi = lazy(() => import('./Parchi'))

type Kind = 'photo' | 'sign' | 'other'
type Preset = { id: string; label: Key; kind: Kind; w: number; h: number; min: number; max: number; dpi: number }

const cm = (v: number, dpi: number) => Math.round((v / 2.54) * dpi)

/** Common exam specs (checked Dec 2026). Every value stays editable: notices change between cycles. */
export const PRESETS: Preset[] = [
  { id: 'passport', label: 'rzPPassport', kind: 'photo', w: cm(3.5, 200), h: cm(4.5, 200), min: 20, max: 50, dpi: 200 },
  { id: 'ssc-sign', label: 'rzPSscSign', kind: 'sign', w: cm(6, 200), h: cm(2, 200), min: 10, max: 20, dpi: 200 },
  { id: 'rrb-sign', label: 'rzPRrbSign', kind: 'sign', w: cm(3.5, 200), h: cm(2, 200), min: 30, max: 49, dpi: 200 },
  { id: 'ibps-photo', label: 'rzPIbpsPhoto', kind: 'photo', w: 200, h: 230, min: 20, max: 50, dpi: 200 },
  { id: 'ibps-sign', label: 'rzPIbpsSign', kind: 'sign', w: 140, h: 60, min: 10, max: 20, dpi: 200 },
  { id: 'ibps-thumb', label: 'rzPIbpsThumb', kind: 'other', w: 240, h: 240, min: 20, max: 50, dpi: 200 },
  { id: 'ibps-decl', label: 'rzPIbpsDecl', kind: 'other', w: 800, h: 400, min: 50, max: 100, dpi: 200 },
  { id: 'nta-photo', label: 'rzPNtaPhoto', kind: 'photo', w: cm(3.5, 200), h: cm(4.5, 200), min: 10, max: 200, dpi: 200 },
  { id: 'nta-sign', label: 'rzPNtaSign', kind: 'sign', w: cm(6, 200), h: cm(2, 200), min: 4, max: 30, dpi: 200 },
  { id: 'upsc-photo', label: 'rzPUpscPhoto', kind: 'photo', w: 400, h: 500, min: 20, max: 300, dpi: 200 },
  { id: 'upsc-sign', label: 'rzPUpscSign', kind: 'sign', w: 600, h: 350, min: 20, max: 300, dpi: 200 },
  { id: 'custom', label: 'rzPCustom', kind: 'other', w: 400, h: 400, min: 10, max: 100, dpi: 200 }
]

export default function Tools() {
  const { t } = useI18n()
  const [open, setOpen] = useState<'resizer' | 'micro' | 'parchi' | null>(() => pendingTool())
  const [nonce, setNonce] = useState(0)
  // Orders viewer "Edit" -> Resizer / Micro Maker while this tab is already open: reopen the tool with the file.
  useEffect(() => {
    const h = () => { const tl = pendingTool(); if (tl) { setOpen(tl); setNonce((n) => n + 1) } }
    window.addEventListener(TOOL_EVENT, h)
    return () => window.removeEventListener(TOOL_EVENT, h)
  }, [])
  if (open === 'resizer') return <Resizer key={nonce} onBack={() => setOpen(null)} />
  if (open === 'micro') return <Suspense fallback={<div className="tools"><span className="spinner mm-wait" aria-hidden="true" /></div>}><Micro key={nonce} onBack={() => setOpen(null)} /></Suspense>
  if (open === 'parchi') return <Suspense fallback={<div className="tools"><span className="spinner mm-wait" aria-hidden="true" /></div>}><Parchi onBack={() => setOpen(null)} /></Suspense>
  return (
    <section className="tools">
      <div className="tools-grid">
        <button type="button" className="card tool-card" onClick={() => setOpen('resizer')} data-tool="resizer">
          <span className="tool-ic"><Icon name="resize" size={26} /></span>
          <span className="tool-tx"><strong>{t('rzTitle')}</strong><small>{t('rzSub')}</small></span>
          <Icon name="chevr" size={18} className="tool-chev" />
        </button>
        <button type="button" className="card tool-card" onClick={() => setOpen('micro')} data-tool="micro">
          <span className="tool-ic"><Icon name="micro" size={26} /></span>
          <span className="tool-tx"><strong>{t('mmTitle')}</strong><small>{t('mmSub')}</small></span>
          <Icon name="chevr" size={18} className="tool-chev" />
        </button>
        <button type="button" className="card tool-card" onClick={() => setOpen('parchi')} data-tool="parchi">
          <span className="tool-ic"><Icon name="parchi" size={26} /></span>
          <span className="tool-tx"><strong>{t('pcTitle')}</strong><small>{t('pcSub')}</small></span>
          <Icon name="chevr" size={18} className="tool-chev" />
        </button>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ image helpers */

function loadImg(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  return new Promise((ok, bad) => {
    const i = new Image()
    i.onload = () => (i.naturalWidth ? ok(i) : bad(new Error('bad')))
    i.onerror = () => bad(new Error('bad'))
    i.src = url
  })
}

export type Fmt = 'jpg' | 'jpeg' | 'png' | 'webp' | 'pdf'
export const FORMATS: { id: Fmt; label: string }[] = [
  { id: 'jpg', label: 'JPG' }, { id: 'jpeg', label: 'JPEG' }, { id: 'png', label: 'PNG' }, { id: 'webp', label: 'WEBP' }, { id: 'pdf', label: 'PDF' }
]

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), type, q))

/** Writes the DPI into the JFIF header (canvas JPEGs carry 1:1 aspect only). */
function jfifDpi(u: Uint8Array, dpi: number): Uint8Array {
  // FFD8 FFE0 len(2) 'JFIF\0' ver(2) units(1) xd(2) yd(2)
  if (u[2] === 0xff && u[3] === 0xe0 && u[6] === 0x4a && u[7] === 0x46 && u[8] === 0x49 && u[9] === 0x46) {
    u[13] = 1
    u[14] = dpi >> 8; u[15] = dpi & 255
    u[16] = dpi >> 8; u[17] = dpi & 255
  }
  return u
}

/** Grows a JPEG to at least `bytes` with comment segments (forms check KB; the picture is unchanged). */
function padJpeg(u: Uint8Array, bytes: number): Uint8Array {
  let need = bytes - u.length
  if (need <= 0) return u
  const segs: Uint8Array[] = []
  while (need > 0) {
    const body = Math.min(65533, Math.max(1, need - 4))
    const s = new Uint8Array(body + 4)
    s[0] = 0xff; s[1] = 0xfe; s[2] = (body + 2) >> 8; s[3] = (body + 2) & 255
    s.fill(0x20, 4)
    segs.push(s)
    need -= s.length
  }
  const extra = segs.reduce((a, s) => a + s.length, 0)
  const out = new Uint8Array(u.length + extra)
  out.set(u.subarray(0, 2), 0)
  let o = 2
  for (const s of segs) { out.set(s, o); o += s.length }
  out.set(u.subarray(2), o)
  return out
}

let crcT: Uint32Array | null = null
function crc32(b: Uint8Array): number {
  if (!crcT) {
    crcT = new Uint32Array(256)
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0 }
  }
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** PNG: pHYs chunk for the DPI, and a text chunk to reach min KB. Both go right after IHDR. */
function pngFix(u: Uint8Array, dpi: number, bytes: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const c = new Uint8Array(12 + data.length)
    const v = new DataView(c.buffer)
    v.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i)
    c.set(data, 8)
    v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)))
    return c
  }
  const ppm = Math.round(dpi / 0.0254)
  const phys = new Uint8Array(9); const pv = new DataView(phys.buffer)
  pv.setUint32(0, ppm); pv.setUint32(4, ppm); phys[8] = 1
  const parts = [chunk('pHYs', phys)]
  const need = bytes - u.length - parts[0].length
  if (need > 0) {
    const txt = new Uint8Array(Math.max(8, need - 12)).fill(0x20)
    txt.set([0x43, 0x6f, 0x6d, 0x6d, 0x65, 0x6e, 0x74, 0]) // "Comment\0"
    parts.push(chunk('tEXt', txt))
  }
  const at = 8 + 25 // signature + IHDR chunk
  const extra = parts.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(u.length + extra)
  out.set(u.subarray(0, at), 0)
  let o = at
  for (const p of parts) { out.set(p, o); o += p.length }
  out.set(u.subarray(at), o)
  return out
}

/** One page PDF, page size = picture size at the DPI, the JPEG embedded as is (DCTDecode). */
function jpegPdf(jpg: Uint8Array, w: number, h: number, dpi: number): Uint8Array {
  const pw = ((w / dpi) * 72).toFixed(2), ph = ((h / dpi) * 72).toFixed(2)
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offs: number[] = []
  let len = 0
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length }
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`
  put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  const obj = (n: number, body: () => void) => { offs[n] = len; put(`${n} 0 obj\n`); body(); put('\nendobj\n') }
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'))
  obj(2, () => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'))
  obj(3, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`))
  obj(4, () => { put(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); put(jpg); put('\nendstream') })
  obj(5, () => put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`))
  const xref = len
  put(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offs[n]).padStart(10, '0')} 00000 n \n`).join('')}`)
  put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(len)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

/** Largest quality whose file is at most maxBytes (or the smallest it can do, flagged big). */
async function fitQuality(c: HTMLCanvasElement, type: string, maxBytes: number): Promise<{ b: Blob; big: boolean }> {
  const top = await toBlob(c, type, 0.97)
  if (top.size <= maxBytes) return { b: top, big: false }
  let lo = 0.05, hi = 0.97, best: Blob | null = null
  for (let i = 0; i < 9; i++) {
    const q = (lo + hi) / 2
    const b = await toBlob(c, type, q)
    if (b.size <= maxBytes) { best = b; lo = q } else hi = q
  }
  if (best) return { b: best, big: false }
  return { b: await toBlob(c, type, 0.05), big: true }
}

type Out = { blob: Blob; url: string; kb: number; big: boolean; small: boolean; fmt: Fmt }

const PDF_OVERHEAD = 900

/** Makes the file in the chosen format inside min..max KB where the format allows it. */
async function encode(c: HTMLCanvasElement, minKB: number, maxKB: number, dpi: number, fmt: Fmt): Promise<Out> {
  const max = maxKB * 1024
  const min = minKB * 1024
  // Stay a little inside the range so the form's own KB rounding never rejects it.
  const padGoal = Math.min(max - 256, min + 512)
  let u: Uint8Array, type: string, big = false
  if (fmt === 'png') {
    const b = await toBlob(c, 'image/png')
    big = b.size > max
    u = pngFix(new Uint8Array(await b.arrayBuffer()), dpi, b.size < min ? padGoal : 0)
    type = 'image/png'
  } else if (fmt === 'webp') {
    const r = await fitQuality(c, 'image/webp', max)
    if (r.b.type !== 'image/webp') throw new Error('webp')
    big = r.big
    u = new Uint8Array(await r.b.arrayBuffer())
    type = 'image/webp'
  } else {
    const isPdf = fmt === 'pdf'
    const r = await fitQuality(c, 'image/jpeg', isPdf ? max - PDF_OVERHEAD : max)
    big = r.big
    u = jfifDpi(new Uint8Array(await r.b.arrayBuffer()), dpi)
    if (u.length + (isPdf ? PDF_OVERHEAD : 0) < min) u = padJpeg(u, padGoal - (isPdf ? PDF_OVERHEAD : 0))
    if (isPdf) { u = jpegPdf(u, c.width, c.height, dpi); type = 'application/pdf' } else type = 'image/jpeg'
  }
  const blob = new Blob([u], { type })
  return { blob, url: URL.createObjectURL(blob), kb: blob.size / 1024, big: big || blob.size > max, small: blob.size < min, fmt }
}

/* ------------------------------------------------------------------ Resizer */

function Resizer({ onBack }: { onBack: () => void }) {
  const { t } = useI18n()
  const [pid, setPid] = useState('passport')
  const preset = PRESETS.find((p) => p.id === pid) || PRESETS[0]
  const [w, setW] = useState(preset.w)
  const [h, setH] = useState(preset.h)
  const [min, setMin] = useState(preset.min)
  const [max, setMax] = useState(preset.max)
  const [mode, setMode] = useState<'crop' | 'fit'>('crop')
  const [clean, setClean] = useState(false)
  const [fmt, setFmt] = useState<Fmt>('jpg')
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [off, setOff] = useState({ x: 0, y: 0 })
  const [out, setOut] = useState<Out | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const choose = (id: string) => {
    const p = PRESETS.find((x) => x.id === id) || PRESETS[0]
    setPid(p.id); setW(p.w); setH(p.h); setMin(p.min); setMax(p.max)
    setMode(p.kind === 'sign' ? 'fit' : 'crop')
    setClean(p.kind === 'sign')
    setOff({ x: 0, y: 0 }); setZoom(1)
  }

  const ok = w >= 20 && h >= 20 && w <= 4000 && h <= 4000 && min >= 0 && max > min

  // Draw the output picture whenever anything changes.
  const geo = useMemo(() => {
    if (!img || !ok) return null
    const iw = img.naturalWidth, ih = img.naturalHeight
    const s = (mode === 'crop' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih)) * zoom
    const dw = iw * s, dh = ih * s
    const mx = Math.abs(dw - w) / 2, my = Math.abs(dh - h) / 2
    return { dw, dh, mx, my, x: (w - dw) / 2 + off.x * mx, y: (h - dh) / 2 + off.y * my }
  }, [img, w, h, mode, zoom, off, ok])

  useEffect(() => {
    const c = canvas.current
    if (!c || !img || !geo) return
    c.width = w; c.height = h
    const g = c.getContext('2d', { willReadFrequently: clean })!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, w, h)
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, geo.x, geo.y, geo.dw, geo.dh)
    if (clean) {
      // Paper turns pure white, ink stays (signatures scanned on a phone come out grey).
      const d = g.getImageData(0, 0, w, h)
      const p = d.data
      for (let i = 0; i < p.length; i += 4) {
        const l = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]
        if (l > 165) { p[i] = p[i + 1] = p[i + 2] = 255 } else {
          const k = Math.max(0, (l - 40) / 125)
          p[i] = Math.round(p[i] * k); p[i + 1] = Math.round(p[i + 1] * k); p[i + 2] = Math.round(p[i + 2] * k)
        }
      }
      g.putImageData(d, 0, 0)
    }
    setOut((o) => { if (o) URL.revokeObjectURL(o.url); return null })
  }, [img, geo, w, h, clean])

  useEffect(() => () => { if (out) URL.revokeObjectURL(out.url) }, [out])

  const pick = async (f?: File | null) => {
    if (!f) return
    setErr('')
    try {
      const i = await loadImg(f)
      setImg(i); setOff({ x: 0, y: 0 }); setZoom(1)
    } catch { setErr(t('rzBadFile')) }
  }

  // A photo sent from the Orders viewer.
  useEffect(() => {
    const f = takeToolFile('resizer')
    if (f) void pick(f)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const make = async () => {
    if (!canvas.current || !ok) return
    setBusy(true)
    try { setOut(await encode(canvas.current, min, max, preset.dpi, fmt)) } catch (e) { setErr(t((e as Error)?.message === 'webp' ? 'rzNoWebp' : 'rzBadFile')) } finally { setBusy(false) }
  }

  const save = () => out && download(out.blob, `${pid}-${w}x${h}.${out.fmt}`)

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!geo) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y }
  }
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || !geo) return
    const k = w / (e.currentTarget.clientWidth || w)
    const nx = geo.mx ? d.ox + ((e.clientX - d.x) * k) / geo.mx : 0
    const ny = geo.my ? d.oy + ((e.clientY - d.y) * k) / geo.my : 0
    setOff({ x: Math.max(-1, Math.min(1, nx)), y: Math.max(-1, Math.min(1, ny)) })
  }
  const up = () => { drag.current = null }

  const num = (v: string) => Math.max(0, Math.round(Number(v) || 0))

  return (
    <section className="tools rz">
      <button type="button" className="btn ghost small rz-back" onClick={onBack}><Icon name="back" size={18} /> {t('rzBack')}</button>
      <div className="card">
        <h2 className="rz-h">{t('rzTitle')}</h2>
        <p className="muted rz-lead">{t('rzLead')}</p>

        <label className="field">
          <span>{t('rzPreset')}</span>
          <select value={pid} onChange={(e) => choose(e.target.value)}>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{t(p.label)}</option>)}
          </select>
        </label>

        <div className="grid2 rz-nums">
          <label className="field"><span>{t('rzWidth')}</span><input type="number" inputMode="numeric" value={w || ''} onChange={(e) => setW(num(e.target.value))} /></label>
          <label className="field"><span>{t('rzHeight')}</span><input type="number" inputMode="numeric" value={h || ''} onChange={(e) => setH(num(e.target.value))} /></label>
          <label className="field"><span>{t('rzMinKb')}</span><input type="number" inputMode="numeric" value={min} onChange={(e) => setMin(num(e.target.value))} /></label>
          <label className="field"><span>{t('rzMaxKb')}</span><input type="number" inputMode="numeric" value={max || ''} onChange={(e) => setMax(num(e.target.value))} /></label>
        </div>
        <div className="field rz-fmt">
          <span>{t('rzFormat')}</span>
          <div className="seg" role="radiogroup" aria-label={t('rzFormat')}>
            {FORMATS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={fmt === f.id} className={fmt === f.id ? 'on' : ''}
                onClick={() => { setFmt(f.id); setOut(null) }}>{f.label}</button>
            ))}
          </div>
          {fmt === 'png' && <small className="hint">{t('rzPngNote')}</small>}
        </div>
        {!ok && <p className="ed-warn" role="alert">{t('rzBadSize')}</p>}
        <p className="hint rz-note">{t('rzCheckNotice')}</p>
      </div>

      <div className="card">
        {!img ? (
          <div className="rz-pick">
            <button type="button" className="ed-big primary" onClick={() => camera.current?.click()}>
              <Icon name="camera" size={28} /><strong>{t('edCamera')}</strong>
            </button>
            <button type="button" className="ed-big" onClick={() => gallery.current?.click()}>
              <Icon name="image" size={28} /><strong>{t('edGallery')}</strong>
            </button>
          </div>
        ) : (
          <>
            <div className="seg rz-seg">
              <button type="button" className={mode === 'crop' ? 'on' : ''} onClick={() => { setMode('crop'); setOff({ x: 0, y: 0 }) }}><Icon name="crop" size={16} /> {t('rzCrop')}</button>
              <button type="button" className={mode === 'fit' ? 'on' : ''} onClick={() => { setMode('fit'); setOff({ x: 0, y: 0 }); setZoom(1) }}><Icon name="full" size={16} /> {t('rzFit')}</button>
            </div>
            <div className="rz-stage">
              <canvas ref={canvas} className="rz-canvas" style={{ aspectRatio: `${w} / ${h}` }}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            </div>
            {mode === 'crop' && (
              <label className="field rz-zoom">
                <span>{t('rzZoom')} · <small className="muted">{t('rzDragHint')}</small></span>
                <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
              </label>
            )}
            <label className="check-row rz-clean">
              <input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} />
              <span>{t('rzClean')}</span>
            </label>
            <div className="rz-actions">
              <button type="button" className="btn" onClick={() => gallery.current?.click()}><Icon name="retake" size={18} /> {t('rzChange')}</button>
              <button type="button" className="btn primary" disabled={!ok || busy} onClick={make}>
                {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="resize" size={18} />} {t('rzMakeFmt', { f: fmt.toUpperCase() })}
              </button>
            </div>
            {out && (
              <div className="rz-out" role="status">
                <div className="rz-out-tx">
                  <strong>{out.fmt.toUpperCase()} · {w} × {h} px · {out.kb.toFixed(1)} KB</strong>
                  <small className="muted">{out.big ? t(out.fmt === 'png' ? 'rzPngBig' : 'rzTooBig') : out.small ? t('rzTooSmall') : t('rzFits', { min, max })}</small>
                </div>
                <button type="button" className="btn primary" onClick={save}><Icon name="download" size={18} /> {t('rzDownload')}</button>
              </div>
            )}
          </>
        )}
        {err && <p className="ed-warn" role="alert">{err}</p>}
        <p className="ed-privacy"><Icon name="shield" size={16} /> {t('rzPrivacy')}</p>
      </div>

      <input ref={gallery} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
    </section>
  )
}
