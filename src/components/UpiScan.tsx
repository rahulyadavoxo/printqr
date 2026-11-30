import { ChangeEvent, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { useI18n } from '../lib/i18n'

/** UPI ID from a UPI QR (upi://pay?pa=...) or a plain "name@bank" text. Empty when it is not a UPI QR. */
export function upiFromQr(text: string): string {
  const s = (text || '').trim()
  let pa = ''
  if (/^upi:/i.test(s)) {
    const q = s.slice(s.indexOf('?') + 1)
    try { pa = new URLSearchParams(q).get('pa') || '' } catch { pa = '' }
  } else pa = s
  pa = pa.trim()
  return /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-]{1,64}$/.test(pa) ? pa : ''
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
let detector: Detector | null | undefined
function nativeDetector(): Detector | null {
  if (detector !== undefined) return detector
  try {
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
    detector = BD ? new BD({ formats: ['qr_code'] }) : null
  } catch { detector = null }
  return detector
}

/** Read one crop of the source with jsQR, as is and mirrored (front cameras / phone screens seen in a mirror). */
function readCrop(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, out: number, canvas: HTMLCanvasElement): string {
  const k = Math.min(1, out / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k))
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return ''
  for (const flip of [false, true]) {
    ctx.setTransform(flip ? -1 : 1, 0, 0, 1, flip ? w : 0, 0)
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h)
    const img = ctx.getImageData(0, 0, w, h)
    const r = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' })
    if (r?.data) { ctx.setTransform(1, 0, 0, 1, 0, 0); return r.data }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return ''
}

/** Whole picture, then the middle (where the frame is) at higher detail. */
function decodeJs(src: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement): string {
  const whole = readCrop(src, 0, 0, w, h, 900, canvas)
  if (whole) return whole
  const side = Math.min(w, h) * 0.75
  return readCrop(src, (w - side) / 2, (h - side) / 2, side, side, 900, canvas)
}

type ZxReader = typeof import('zxing-wasm/reader')
let zx: Promise<ZxReader | null> | null = null
/** ZXing (C++ in WebAssembly, bundled): far better than jsQR on blurry, glary phone screens and small QRs. */
function zxing(): Promise<ZxReader | null> {
  if (!zx) {
    zx = import('zxing-wasm/reader').then((m) => {
      m.setZXingModuleOverrides({ locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? zxingWasmUrl : prefix + path) })
      return m
    }).catch(() => null)
  }
  return zx
}

async function readZx(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, canvas: HTMLCanvasElement, flip: boolean): Promise<string> {
  const m = await zxing()
  if (!m) return ''
  const w = Math.max(1, Math.round(sw)), h = Math.max(1, Math.round(sh))
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return ''
  ctx.setTransform(flip ? -1 : 1, 0, 0, 1, flip ? w : 0, 0)
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  try {
    const r = await m.readBarcodes(ctx.getImageData(0, 0, w, h), { formats: ['QRCode'], tryHarder: true, tryInvert: true, tryRotate: true, tryDownscale: true, maxNumberOfSymbols: 1 })
    return r.find((x) => x.isValid && x.text)?.text || ''
  } catch {
    return ''
  }
}

async function decode(src: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement): Promise<string> {
  const d = nativeDetector()
  if (d) {
    try { const r = await d.detect(src); if (r[0]?.rawValue) return r[0].rawValue } catch { /* fall back */ }
  }
  // Centre (where the box is) at full detail, then the whole picture. ZXing reads mirrored QRs by itself.
  const flip = false
  const side = Math.min(w, h) * 0.8
  const a = await readZx(src, (w - side) / 2, (h - side) / 2, side, side, canvas, flip)
  if (a) return a
  const b = await readZx(src, 0, 0, w, h, canvas, flip)
  if (b) return b
  return decodeJs(src, w, h, canvas)
}

/** Button beside the UPI field: scan the shop's UPI QR with the camera or from a photo and fill the UPI ID. */
export function UpiScanButton({ onFound }: { onFound: (upi: string) => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="su-scan" onClick={() => setOpen(true)} title={t('upiScan')} aria-label={t('upiScan')}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
          <rect x="8" y="8" width="3" height="3" /><rect x="13" y="8" width="3" height="3" /><rect x="8" y="13" width="3" height="3" /><path d="M13 13h3v3" />
        </svg>
      </button>
      {open && <ScanDialog onClose={() => setOpen(false)} onFound={(u) => { setOpen(false); onFound(u) }} />}
    </>
  )
}

function ScanDialog({ onClose, onFound }: { onClose: () => void; onFound: (upi: string) => void }) {
  const { t } = useI18n()
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(document.createElement('canvas'))
  const fileRef = useRef<HTMLInputElement>(null)
  const [cam, setCam] = useState<'wait' | 'on' | 'off'>('wait')
  const [err, setErr] = useState('')
  const [cams, setCams] = useState<MediaDeviceInfo[]>([])
  const [camIdx, setCamIdx] = useState(-1)
  const [mirror, setMirror] = useState(false)

  function got(text: string): boolean {
    if (!text) return false
    const u = upiFromQr(text)
    if (u) { onFound(u); return true }
    setErr(t('upiScanNotUpi'))
    return false
  }

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer = 0
    let stop = false
    let reading = false
    const loop = async () => {
      if (stop) return
      const v = video.current
      if (v && v.readyState >= 2 && !reading) {
        reading = true
        const text = await decode(v, v.videoWidth, v.videoHeight, canvas.current)
        reading = false
        if (stop) return
        const u = upiFromQr(text)
        if (u) { stop = true; onFound(u); return }
        if (text) setErr(t('upiScanNotUpi'))
      }
      timer = window.setTimeout(loop, 150)
    }
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera')
        const chosen = camIdx >= 0 ? cams[camIdx] : undefined
        const video0: MediaTrackConstraints = chosen
          ? { deviceId: { exact: chosen.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        stream = await navigator.mediaDevices.getUserMedia({ video: video0, audio: false })
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return }
        const track = stream.getVideoTracks()[0]
        const facing = track?.getSettings?.().facingMode
        const label = (track?.label || '').toLowerCase()
        // Front / laptop camera: show it like a mirror so moving the QR feels natural (decoding reads both ways).
        setMirror(facing === 'user' || (!facing && !/back|rear|environment/.test(label)))
        try {
          const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
          if (!stop) setCams(all)
        } catch { /* ignore */ }
        const v = video.current!
        v.srcObject = stream
        await v.play()
        setCam('on')
        loop()
      } catch {
        if (!stop) setCam('off')
      }
    })()
    return () => { stop = true; window.clearTimeout(timer); stream?.getTracks().forEach((x) => x.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camIdx])

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr('')
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = async () => {
      const text = await decode(img, img.naturalWidth, img.naturalHeight, canvas.current)
      URL.revokeObjectURL(url)
      if (!text) setErr(t('upiScanNone'))
      else got(text)
    }
    img.onerror = () => { URL.revokeObjectURL(url); setErr(t('upiScanNone')) }
    img.src = url
  }

  return (
    <div className="su-scan-back" role="dialog" aria-modal="true" aria-label={t('upiScan')} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="su-scan-box">
        <h2>{t('upiScan')}</h2>
        <p className="su-scan-help">{cam === 'off' ? t('upiScanNoCam') : t('upiScanHelp')}</p>
        <div className="su-scan-view" hidden={cam === 'off'}>
          <video ref={video} muted playsInline style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
          <span className="su-scan-frame" aria-hidden="true" />
          {cams.length > 1 && (
            <button type="button" className="su-scan-switch" onClick={() => setCamIdx((i) => ((i < 0 ? 0 : i) + 1) % cams.length)}>
              {t('upiScanSwitch')}
            </button>
          )}
        </div>
        {err && <p className="notice error" role="alert">{err}</p>}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} />
        <button type="button" className="su-cta" onClick={() => fileRef.current?.click()}>{t('upiScanPhoto')}</button>
        <button type="button" className="link su-scan-close" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  )
}
