/**
 * The A4 counter poster (794 x 1123 CSS px = A4 at 96 dpi). The same element is the live preview,
 * the PNG download and the printed page (both made from an html2canvas render of it).
 */
import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { PosterLogo, PosterQrStyle, PosterTheme, Shop } from '../lib/supabase'
import { rupees } from '../lib/pricing'
import { useI18n } from '../lib/i18n'

export const POSTER_W = 794
export const POSTER_H = 1123

export type PosterOpts = {
  theme: PosterTheme
  qs: PosterQrStyle
  logo: PosterLogo
  tagline: string
  headline: string
  footer: string
  rates: boolean
  steps: boolean
  link: boolean
  phone: boolean
}

const INK = '#14170f'
export const THEME_DEEP: Record<PosterTheme, string> = { lime: '#3f5d0f', paper: '#14170f', sunrise: '#9a3412', ocean: '#075985' }
export const THEME_ACC: Record<PosterTheme, string> = { lime: '#a6e22e', paper: '#14170f', sunrise: '#f59e0b', ocean: '#38bdf8' }

export function initials(s: string): string {
  const w = s.trim().split(/\s+/).filter(Boolean)
  return (((w[0] || 'P')[0] || 'P') + (w[1] ? w[1][0] : '')).toUpperCase()
}

/** The Receipto mark used in the poster header and in the middle of the QR. */
function ReceiptoMark({ r = 34 }: { r?: number }) {
  return (
    <svg viewBox="0 0 128 128" aria-hidden="true">
      <rect width="128" height="128" rx={r} fill="#A6E22E" />
      <path d="M34 20H78L98 40V108H34Z" fill="#0B1210" />
      <path d="M78 20V40H98Z" fill="#6FA012" />
      <path d="M49.77 84H60.8V69.47h7.72c10.69 0 17.28-6.35 17.28-15.94 0-9.53-6.47-16.1-16.97-16.1H49.77ZM60.8 60.75V46.38h5.69c5.19 0 7.87 2.78 7.87 7.15 0 4.31-2.68 7.22-7.84 7.22Z" fill="#A6E22E" />
      <rect x="46" y="94" width="40" height="5" rx="2.5" fill="#A6E22E" opacity=".45" />
    </svg>
  )
}

/** QR modules as SVG (eyes drawn separately, a clear square in the middle for the logo). */
function useQrSvg(url: string, qs: PosterQrStyle, deep: string) {
  return useMemo(() => {
    let n = 0
    let dark: (r: number, c: number) => boolean = () => false
    try {
      const q = QRCode.create(url, { errorCorrectionLevel: 'H' })
      const m = q.modules as unknown as { size: number; data: ArrayLike<number> }
      n = m.size
      dark = (r, c) => !!m.data[r * n + c]
    } catch {
      return null
    }
    const C = 10
    let lm = Math.round(n * 0.2)
    if ((n - lm) % 2) lm++
    const l0 = (n - lm) / 2, l1 = l0 + lm
    const parts: string[] = []
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if ((r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)) continue
        if (r >= l0 - 1 && r < l1 + 1 && c >= l0 - 1 && c < l1 + 1) continue
        if (!dark(r, c)) continue
        const x = c * C, y = r * C
        if (qs === 'dots') parts.push(`<circle cx="${x + 5}" cy="${y + 5}" r="4.5"/>`)
        else if (qs === 'round') parts.push(`<rect x="${x + 0.6}" y="${y + 0.6}" width="8.8" height="8.8" rx="2.8"/>`)
        else parts.push(`<rect x="${x}" y="${y}" width="10.2" height="10.2"/>`)
      }
    }
    const cls = qs === 'classic'
    const eyes = ([[0, 0], [0, n - 7], [n - 7, 0]] as const).map(([r, c]) => {
      const x = c * C, y = r * C
      return `<rect x="${x}" y="${y}" width="${7 * C}" height="${7 * C}" rx="${cls ? 0 : C * 2.1}" fill="${INK}"/>`
        + `<rect x="${x + C}" y="${y + C}" width="${5 * C}" height="${5 * C}" rx="${cls ? 0 : C * 1.4}" fill="#fff"/>`
        + `<rect x="${x + 2 * C}" y="${y + 2 * C}" width="${3 * C}" height="${3 * C}" rx="${cls ? 0 : C * 0.9}" fill="${deep}"/>`
    }).join('')
    const W = n * C
    const hole = `<rect x="${l0 * C}" y="${l0 * C}" width="${lm * C}" height="${lm * C}" rx="${lm * C * 0.24}" fill="#fff"/>`
    return {
      viewBox: `0 0 ${W} ${W}`,
      html: `<g fill="${INK}">${parts.join('')}</g>${eyes}${hole}`,
      // logo square as a fraction of the QR, for the HTML overlay (html2canvas can't load images inside SVG)
      logoFrac: lm / n
    }
  }, [url, qs, deep])
}

function Ico({ d }: { d: string }) {
  return <svg className="qp-ic" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
}
const P_SCAN = 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10'
const P_UP = 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12'
const P_PRINT = 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6M7 14h10v8H7z'
const P_PIN = 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'
const P_PHONE = 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z'
const P_RECEIPT = 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21zM9 8h6M9 12h6M9 16h3'

/** Shrinks a one-line text until it fits its box (keeps the poster to one A4 page). */
function useFit(ref: React.RefObject<HTMLElement>, max: number, min: number, deps: unknown[]) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const run = () => {
      let s = max
      el.style.whiteSpace = 'nowrap'
      el.style.fontSize = s + 'px'
      while (el.scrollWidth > el.clientWidth + 1 && s > min) {
        s -= 2
        el.style.fontSize = s + 'px'
      }
      // still too long at the smallest size: let it wrap
      if (el.scrollWidth > el.clientWidth + 1) el.style.whiteSpace = 'normal'
    }
    run()
    let alive = true
    document.fonts?.ready.then(() => { if (alive) run() })
    return () => { alive = false }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
}

type Props = {
  shop: Shop
  url: string
  counterName: string
  o: PosterOpts
  /** Plus: no Receipto branding, the shop photo can sit in the QR. */
  plus: boolean
  /** Waiting for the dynamic code: show a placeholder instead of a QR that would change. */
  loading?: boolean
}

const QrPoster = forwardRef<HTMLDivElement, Props>(function QrPoster({ shop, url, counterName, o, plus, loading }, ref) {
  const { t } = useI18n()
  const deep = THEME_DEEP[o.theme]
  const qr = useQrSvg(url, o.qs, deep)
  const nameRef = useRef<HTMLHeadingElement>(null)
  const ctaRef = useRef<HTMLHeadingElement>(null)
  const name = shop.name || 'Your shop'
  const headline = o.headline || t('posterHeadline')
  useFit(nameRef, 66, 34, [name])
  useFit(ctaRef, 35, 22, [headline])
  const [photoOk, setPhotoOk] = useState(true)
  useEffect(() => setPhotoOk(true), [shop.logo_url])
  const photo = o.logo === 'shop' && plus && shop.logo_url && photoOk ? shop.logo_url : ''
  const logo = photo ? 'shop' : o.logo === 'shop' ? 'initials' : o.logo
  const ini = initials(name)
  const center = logo === 'shop'
    ? <img src={photo} alt="" crossOrigin="anonymous" onError={() => setPhotoOk(false)} />
    : logo === 'initials' ? <span className="qp-ini">{ini}</span> : <ReceiptoMark />
  const linkText = url.replace(/^https?:\/\//, '')
  const footBits = [o.footer, o.phone && shop.phone ? shop.phone : ''].filter(Boolean)
  return (
    <div ref={ref} className="qposter" data-t={o.theme}>
      <div className="qp-sh a" /><div className="qp-sh b" />
      <header className="qp-head">
        <div className="qp-lgl">
          <div className={`qp-lg${logo === 'initials' ? ' mono' : ''}`}>{center}</div>
          <div className="qp-ps">{t('cardTag')}<small>{t('qpSub')}</small></div>
        </div>
        {!plus && <div className="qp-by">PrintQR by Receipto</div>}
      </header>
      <section>
        <h1 ref={nameRef} className="qp-nm">{name}</h1>
        {shop.address && <div className="qp-loc"><Ico d={P_PIN} /><span>{shop.address}</span></div>}
        {o.tagline && <p className="qp-tgl">{o.tagline}</p>}
        {counterName && <div className="qp-counter"><Ico d={P_RECEIPT} />{counterName}</div>}
      </section>
      <section>
        <div className="qp-frame">
          <i className="qp-br t1" /><i className="qp-br t2" /><i className="qp-br t3" /><i className="qp-br t4" />
          <div className="qp-qb">
            {qr && !loading ? (
              <div className="qp-qr">
                <svg viewBox={qr.viewBox} dangerouslySetInnerHTML={{ __html: qr.html }} role="img" aria-label="Shop QR code" />
                <div className="qp-mid" style={{ width: `${qr.logoFrac * 100 - 4}%`, height: `${qr.logoFrac * 100 - 4}%`, left: `${(104 - qr.logoFrac * 100) / 2}%`, top: `${(104 - qr.logoFrac * 100) / 2}%` }}>{center}</div>
              </div>
            ) : <div className="skel qp-skel" aria-busy="true" />}
          </div>
          <i className="qp-scan" />
        </div>
        {o.link && <div className="qp-lnk">{linkText}</div>}
      </section>
      <h2 ref={ctaRef} className="qp-cta">{headline}</h2>
      {o.steps && (
        <ol className="qp-steps">
          <li><i><Ico d={P_SCAN} /></i>{t('cardScan')}</li>
          <li><i><Ico d={P_UP} /></i>{t('cardUpload')}</li>
          <li><i><Ico d={P_PRINT} /></i>{t('cardCollect')}</li>
        </ol>
      )}
      {o.rates && (
        <div className="qp-rates">
          <div className="qp-rt bw"><small>{t('bw')}</small><b>{rupees(shop.rates.bw_single)}</b><span>{t('perPageShort')}</span></div>
          <div className="qp-rt cl"><small>{t('color')}</small><b>{rupees(shop.rates.color_single)}</b><span>{t('perPageShort')}</span></div>
        </div>
      )}
      <div className="qp-pf">
        {footBits.length > 0 && <span className="qp-own">{o.phone && shop.phone ? <Ico d={P_PHONE} /> : null}{footBits.join('  ·  ')}</span>}
        {!plus && <span>{t('qpPowered')} · print.receipto.in</span>}
      </div>
    </div>
  )
})

export default QrPoster

/** Renders the poster element to a canvas at `scale` x A4@96dpi (html2canvas is loaded on demand). */
export async function posterCanvas(el: HTMLElement, scale: number): Promise<HTMLCanvasElement> {
  const { default: html2canvas } = await import('html2canvas')
  if (document.fonts?.ready) await document.fonts.ready
  return html2canvas(el, {
    scale,
    useCORS: true,
    backgroundColor: null,
    logging: false,
    width: POSTER_W,
    height: POSTER_H,
    windowWidth: 1280,
    onclone: (doc) => {
      const box = doc.querySelector('.qp-scale') as HTMLElement | null
      if (box) box.style.transform = 'none'
      doc.querySelectorAll('.qp-scan').forEach((e) => { (e as HTMLElement).style.display = 'none' })
    }
  })
}

/** Saves the PNG: the share sheet on Android (the app can't save a download link), a download elsewhere. */
export async function savePosterPng(blob: Blob, name: string) {
  const file = new File([blob], name, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (/Android/i.test(navigator.userAgent) && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name })
      return
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return
    }
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 8000)
}

/**
 * Prints the poster image on one A4 page with no margins (same way as the editor: window.print, which the
 * Android app routes to the system print dialog; "Save as PDF" is in that dialog).
 */
export async function printPosterImage(blob: Blob, title: string) {
  document.querySelector('.ed-print')?.remove()
  const url = URL.createObjectURL(blob)
  const box = document.createElement('div')
  box.className = 'ed-print'
  const im = document.createElement('img')
  im.src = url
  im.alt = ''
  box.appendChild(im)
  document.body.appendChild(box)
  await im.decode().catch(() => undefined)
  document.body.classList.add('ed-printing')
  const old = document.title
  document.title = title
  const done = () => {
    document.body.classList.remove('ed-printing')
    document.title = old
    box.remove()
    URL.revokeObjectURL(url)
    window.removeEventListener('afterprint', done)
  }
  window.addEventListener('afterprint', done)
  window.print()
  setTimeout(() => { if (document.body.classList.contains('ed-printing')) done() }, 60000)
}
