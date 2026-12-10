// Windows app update popup, like the Android app's Update screen.
// App 5+: electron-updater downloads in the background (desktop/main.js); this popup shows the progress
// and, once ready, "Update now" restarts into the new version. Older apps (no updater bridge): the page
// compares the app version in the user agent with the newest GitHub release and offers the new installer.
import { useEffect, useState } from 'react'
import { useI18n } from '../lib/i18n'

type UpdState = { current: string; version: string; percent: number; ready: boolean }
type DeskUpd = {
  updState?: () => Promise<UpdState | null>
  updInstall?: () => Promise<boolean>
  updCheck?: () => Promise<boolean>
  onUpd?: (cb: (d: Omit<UpdState, 'current'>) => void) => () => void
}
const SETUP = 'https://github.com/rahulyadavoxo/printqr-releases/releases/latest/download/PrintQR-Setup.exe'
const LATER_KEY = 'pq_desk_upd_later'
const LATER_MS = 3 * 60 * 60 * 1000

function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  if (x.length !== 3 || y.length !== 3 || [...x, ...y].some((n) => !Number.isFinite(n))) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}
function laterFor(v: string): boolean {
  try {
    const s = JSON.parse(localStorage.getItem(LATER_KEY) || 'null') as { v?: string; at?: number } | null
    return !!s && s.v === v && Date.now() - Number(s.at) < LATER_MS
  } catch { return false }
}
/** Electron's user agent carries "<app>/<version> Chrome/... Electron/...". */
function uaVersion(): string {
  const m = /\s[\w.-]+\/(\d+\.\d+\.\d+)\s.*Electron\//i.exec(navigator.userAgent)
  return m ? m[1] : ''
}

export default function DesktopUpdate() {
  const { t } = useI18n()
  const desk = (window as unknown as { PQDesktop?: DeskUpd }).PQDesktop
  const bridged = !!desk?.onUpd && !!desk.updState
  const [cur, setCur] = useState('')
  const [st, setSt] = useState<Omit<UpdState, 'current'> | null>(null)
  const [oldLatest, setOldLatest] = useState('')
  const [later, setLater] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!desk) return undefined
    if (bridged) {
      desk.updState!().then((s) => { if (s) { setCur(s.current); if (s.version) setSt(s) } }).catch(() => {})
      const off = desk.onUpd!((d) => setSt(d))
      return off
    }
    // older Windows app: no updater bridge, so offer the new installer
    const v = uaVersion()
    if (!v) return undefined
    setCur(v)
    let gone = false
    fetch('https://api.github.com/repos/rahulyadavoxo/printqr-releases/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tag_name?: string } | null) => {
        const latest = String(j?.tag_name || '').replace(/^app-v/, '')
        if (!gone && latest && newer(latest, v)) setOldLatest(latest)
      })
      .catch(() => {})
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const v = bridged ? (st?.version || '') : oldLatest
  if (!desk || !v || later || laterFor(v) || (cur && !newer(v, cur))) return null
  const ready = bridged ? !!st?.ready : true
  const pct = st?.percent ?? -1
  const onLater = () => {
    setLater(true)
    try { localStorage.setItem(LATER_KEY, JSON.stringify({ v, at: Date.now() })) } catch { /* ignore */ }
  }
  const onNow = async () => {
    if (!bridged) { window.open(SETUP, '_blank'); return }
    setBusy(true)
    const ok = await desk.updInstall!().catch(() => false)
    if (!ok) setBusy(false)
  }
  return (
    <div className="update-gate desk-upd" role="dialog" aria-modal="true" aria-labelledby="dupd-title">
      <div className="update-panel">
        <div className="update-icon" aria-hidden="true">↑</div>
        <h2 id="dupd-title">{t('updTitle')}</h2>
        <p>{t('dupdBody', { v })}</p>
        {cur && <p className="muted small">{t('dupdCurrent', { v: cur })}</p>}
        {bridged && !ready && (
          <>
            <div className="upd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(pct, 0)}>
              <div className="upd-bar" style={{ width: Math.max(pct, 0) + '%' }} />
            </div>
            <p className="small">{pct <= 0 ? t('updConnecting') : `${t('updDownloading')} ${pct}%`}</p>
          </>
        )}
        {!bridged && <p className="small muted">{t('dupdOldHint')}</p>}
        <button type="button" className="btn primary lg" onClick={() => void onNow()} disabled={busy || !ready}>
          {busy ? t('pleaseWait') : bridged ? t('dupdRestart') : t('dupdDownload')}
        </button>
        <button type="button" className="btn lg" onClick={onLater}>{t('updNotNow')}</button>
      </div>
    </div>
  )
}
