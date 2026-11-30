import { ChangeEvent, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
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

function decode(src: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement): string {
  const max = 1000
  const k = Math.min(1, max / Math.max(w, h))
  canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return ''
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data || ''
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

  function got(text: string): boolean {
    if (!text) return false
    const u = upiFromQr(text)
    if (u) { onFound(u); return true }
    setErr(t('upiScanNotUpi'))
    return false
  }

  useEffect(() => {
    let stream: MediaStream | null = null
    let raf = 0
    let stop = false
    let last = 0
    const tick = (now: number) => {
      if (stop) return
      const v = video.current
      if (v && v.readyState >= 2 && now - last > 200) {
        last = now
        const text = decode(v, v.videoWidth, v.videoHeight, canvas.current)
        if (text && upiFromQr(text)) { stop = true; onFound(upiFromQr(text)); return }
        if (text) setErr(t('upiScanNotUpi'))
      }
      raf = requestAnimationFrame(tick)
    }
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return }
        const v = video.current!
        v.srcObject = stream
        await v.play()
        setCam('on')
        raf = requestAnimationFrame(tick)
      } catch {
        if (!stop) setCam('off')
      }
    })()
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((x) => x.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr('')
    const url = URL.createObjectURL(f)
    const img = new Image()
    img.onload = () => {
      const text = decode(img, img.naturalWidth, img.naturalHeight, canvas.current)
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
          <video ref={video} muted playsInline />
          <span className="su-scan-frame" aria-hidden="true" />
        </div>
        {err && <p className="notice error" role="alert">{err}</p>}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} />
        <button type="button" className="su-cta" onClick={() => fileRef.current?.click()}>{t('upiScanPhoto')}</button>
        <button type="button" className="link su-scan-close" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  )
}
