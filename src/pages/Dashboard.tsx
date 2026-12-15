import { accountPhone, nativeBridge, IN_APP, ON_ANDROID, reportAppVersion } from '../lib/app'
import { setTopColor } from '../lib/theme'
import BarStory from '../components/BarStory'
import { AppDownloadBanner } from '../components/AppDownload'
import { CSSProperties, FormEvent, lazy, ReactNode, Suspense, PointerEvent as RPointerEvent, TouchEvent as RTouchEvent, WheelEvent as RWheelEvent, useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { Counter, isAuthError, recoverSession, DEFAULT_IDCARD_RATE, DEFAULT_PASSPORT_RATE, Order, OrderFile, OrderStatus, plansReady, PosterQrStyle, PosterTheme, PRO_COUNTER_LIMIT, QrDesign, QrLink, qrCodeUrl, Rates, Shop, shopIsPlus, shopIsPro, shopUrl, supabase } from '../lib/supabase'
import { fileHours, FILE_HOURS, HISTORY_DAYS, PlanTier, shopTier, tierFor } from '../lib/plans'
import { BRAND_SWATCHES, inkOn, validHex } from '../lib/brand'
import { DAY_ORDER, normHours, ShopHours } from '../lib/hours'
import AdSlot from '../components/AdSlot'
import { useSession } from '../lib/useSession'
import { rupees } from '../lib/pricing'
import { ding, unlockAudio } from '../lib/sound'
import { Key, useI18n } from '../lib/i18n'
import { useAppSettings } from '../lib/appSettings'
import { canDirectPrint, DesktopPrinter, desktopApi, savedPrinter, savePrinter } from '../lib/desktop'
import noOrdersArt from '../assets/no-orders-waiting.svg'
import { pushState, pushStatus, removePush, setupPush } from '../lib/push'
import { LangToggle, LogoMark, TopBar } from '../components/TopBar'
import QrPoster, { posterCanvas, PosterOpts, POSTER_H, POSTER_W, printPosterImage, savePosterPng, THEME_ACC, THEME_DEEP } from '../components/QrPoster'
import { ThemePref, useTheme } from '../lib/theme'
import Icon from '../components/Icon'
import { isImageName, StoredImageThumb } from '../components/ImagePreview'
import OrderViewer from '../components/OrderViewer'
import { EDIT_EVENT, TOOL_EVENT } from '../lib/editHandoff'
import { BOTTOM, isTab, NAV, savedSidebar, SbMode, SUBS, Tab, TABS } from '../lib/dashNav'
import { DashSkeleton, EditorSkel, OrdersSkel } from '../components/Skeletons'
import { QrLoadBlock } from '../components/QrLoader'
import { Period, startUpgrade, callFn, Tier, TIER_PRICES, yearlyOff } from '../lib/billing'
import type { CouponDeal } from '../lib/billing'
import { ask as askConfirm } from '../components/ConfirmHost'
import { UpiScanButton } from '../components/UpiScan'
import { MAX_UPI_IDS, validUpiId } from '../lib/upi'
import { BillingPayment, downloadReceipt, money } from '../lib/receipt'
import { SELLER } from '../lib/seller'
import { FILE_REPORT_REASONS, FILE_REPORT_REASON_KEY, FileReportReason } from '../lib/fileReports'
import { AppLockCard, DevicesCard, LockOverlay, useAppLock } from '../components/AppLock'
import { CouponBox, ShopNotices, SupportCard, useNotices, readNotice } from '../components/ShopSupport'

// The document editor is a separate chunk, loaded only when the Edit tab opens.
const Editor = lazy(() => import('./editor/Editor'))
// Tools (Resizer and later helpers): own chunk too.
const Tools = lazy(() => import('./tools/Tools'))

function ShopAvatar({ shop, size }: { shop: Shop; size: number }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [shop.logo_url])
  if (!shop.logo_url || broken) return <LogoMark size={size} />
  return (
    <img src={shop.logo_url} width={size} height={size} alt="" onError={() => setBroken(true)}
      style={{ display: 'block', flex: 'none', width: size, height: size, borderRadius: size * 0.23, objectFit: 'cover' }} />
  )
}

function loadImage(file: File): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file)
  return new Promise((ok, bad) => {
    const i = new Image()
    i.onload = () => (i.naturalWidth && i.naturalHeight ? ok({ img: i, url }) : bad(new Error('bad image')))
    i.onerror = () => {
      URL.revokeObjectURL(url)
      bad(new Error('bad image'))
    }
    i.src = url
  })
}

/** Draws the chosen square of the photo into a small JPEG (320px, fast to load). */
function cropJpeg(img: HTMLImageElement, sx: number, sy: number, side: number, px = 320): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = px
  c.height = px
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, px, px)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, side, side, 0, 0, px, px)
  return new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode'))), 'image/jpeg', 0.88))
}

/** Square crop: drag to move, pinch / slider to zoom. */
function PhotoCropper({ img, onCancel, onDone }: {
  img: HTMLImageElement
  onCancel: () => void
  onDone: (sx: number, sy: number, side: number) => void
}) {
  const { t } = useI18n()
  const stageRef = useRef<HTMLDivElement>(null)
  const [S, setS] = useState(280)
  const w = img.naturalWidth
  const h = img.naturalHeight
  const base = S / Math.min(w, h)
  const [zoom, setZoom] = useState(1)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const scale = base * zoom
  const clamp = useCallback((x: number, y: number, sc: number) => ({
    x: Math.min(0, Math.max(S - w * sc, x)),
    y: Math.min(0, Math.max(S - h * sc, y))
  }), [S, w, h])

  useEffect(() => {
    const el = stageRef.current
    const size = el ? Math.round(el.getBoundingClientRect().width) : 280
    setS(size)
    const b = size / Math.min(w, h)
    setZoom(1)
    setPos({ x: (size - w * b) / 2, y: (size - h * b) / 2 })
  }, [img, w, h])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    document.body.classList.add('no-scroll')
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.classList.remove('no-scroll')
    }
  }, [onCancel])

  function zoomTo(z: number, cx = S / 2, cy = S / 2) {
    const nz = Math.min(4, Math.max(1, z))
    const ns = base * nz
    // keep the point under (cx, cy) in place
    const ix = (cx - pos.x) / scale
    const iy = (cy - pos.y) / scale
    setZoom(nz)
    setPos(clamp(cx - ix * ns, cy - iy * ns, ns))
  }

  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dist: number; zoom: number } | null>(null)
  function down(e: RPointerEvent) {
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom }
    }
  }
  function move(e: RPointerEvent) {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const cur = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, cur)
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()]
      const rect = stageRef.current!.getBoundingClientRect()
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      zoomTo(gesture.current.zoom * (d / gesture.current.dist), (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top)
    } else if (pointers.current.size === 1) {
      setPos((p) => clamp(p.x + cur.x - prev.x, p.y + cur.y - prev.y, scale))
    }
  }
  function up(e: RPointerEvent) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) gesture.current = null
  }
  function wheel(e: RWheelEvent) {
    const rect = stageRef.current!.getBoundingClientRect()
    zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - rect.left, e.clientY - rect.top)
  }

  return (
    <div className="crop-overlay" role="dialog" aria-modal="true" aria-label={t('cropTitle')}>
      <div className="crop-sheet">
        <h2 className="card-title">{t('cropTitle')}</h2>
        <div className="crop-stage" ref={stageRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
          <img src={img.src} alt="" draggable={false}
            style={{ width: w * scale, height: h * scale, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
          <div className="crop-frame" aria-hidden="true" />
        </div>
        <label className="crop-zoom">
          <Icon name="image" size={16} />
          <input type="range" min={1} max={4} step={0.01} value={zoom} aria-label={t('cropZoom')}
            onChange={(e) => zoomTo(Number(e.target.value))} />
          <Icon name="image" size={22} />
        </label>
        <p className="small muted center">{t('cropHint')}</p>
        <div className="crop-actions">
          <button type="button" className="btn lg" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="btn primary lg" onClick={() => onDone(-pos.x / scale, -pos.y / scale, S / scale)}>{t('cropSave')}</button>
        </div>
      </div>
    </div>
  )
}

function ShopPhotoField({ shop, onSaved }: { shop: Shop; onSaved: (s: Shop) => void }) {
  const { t, te } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)

  async function clearOld(keep?: string) {
    const { data } = await supabase.storage.from('shop-logos').list(shop.id)
    const old = (data || []).map((o) => `${shop.id}/${o.name}`).filter((p) => p !== keep)
    if (old.length) await supabase.storage.from('shop-logos').remove(old)
  }
  const [crop, setCrop] = useState<{ img: HTMLImageElement; url: string } | null>(null)
  function closeCrop() {
    if (crop) URL.revokeObjectURL(crop.url)
    setCrop(null)
    if (input.current) input.current.value = ''
  }
  async function pick(file: File | undefined) {
    if (!file) return
    setMsg(null)
    try {
      setCrop(await loadImage(file))
    } catch {
      setMsg({ text: t('shopPhotoBad'), error: true })
      if (input.current) input.current.value = ''
    }
  }
  async function save(sx: number, sy: number, side: number) {
    if (!crop) return
    setBusy(true)
    try {
      let blob: Blob
      try {
        blob = await cropJpeg(crop.img, sx, sy, side)
      } catch {
        return setMsg({ text: t('shopPhotoBad'), error: true })
      } finally {
        closeCrop()
      }
      const path = `${shop.id}/logo-${Date.now()}.jpg`
      const up = await supabase.storage.from('shop-logos').upload(path, blob, { contentType: 'image/jpeg', upsert: true })
      if (up.error) return setMsg({ text: te(up.error), error: true })
      const url = supabase.storage.from('shop-logos').getPublicUrl(path).data.publicUrl
      const { data, error } = await supabase.from('shops').update({ logo_url: url }).eq('id', shop.id).select().single()
      if (error) return setMsg({ text: te(error), error: true })
      onSaved(data as Shop)
      setMsg({ text: t('shopPhotoSaved'), error: false })
      void clearOld(path)
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    if (!await askConfirm(t('shopPhotoRemoveAsk'), { icon: 'image' })) return
    setMsg(null)
    setBusy(true)
    try {
      const { data, error } = await supabase.from('shops').update({ logo_url: null }).eq('id', shop.id).select().single()
      if (error) return setMsg({ text: te(error), error: true })
      onSaved(data as Shop)
      void clearOld()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="field">
      <span>{t('shopPhoto')}</span>
      <div className="photo-row">
        <ShopAvatar shop={shop} size={64} />
        <div className="photo-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? t('shopPhotoUploading') : shop.logo_url ? t('shopPhotoChange') : t('shopPhotoAdd')}
          </button>
          {shop.logo_url && !busy && (
            <button type="button" className="btn ghost" onClick={remove}>{t('shopPhotoRemove')}</button>
          )}
        </div>
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
      <small className="hint">{t('shopPhotoHint')}</small>
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      {crop && <PhotoCropper img={crop.img} onCancel={closeCrop} onDone={(x, y, side) => void save(x, y, side)} />}
    </div>
  )
}

export function ThemeToggle() {
  const { t } = useI18n()
  const { pref, setTheme } = useTheme()
  const opts: { id: ThemePref; label: Key; icon: string }[] = [
    { id: 'light', label: 'themeLight', icon: 'sun' },
    { id: 'dark', label: 'themeDark', icon: 'moon' },
    { id: 'system', label: 'themeAuto', icon: 'auto' }
  ]
  return (
    <div className="theme-seg" role="group" aria-label={t('theme')}>
      {opts.map((o) => (
        <button key={o.id} type="button" className={pref === o.id ? 'on' : ''} aria-pressed={pref === o.id} onClick={() => setTheme(o.id)}>
          <Icon name={o.icon} size={16} /> {t(o.label)}
        </button>
      ))}
    </div>
  )
}

/** Small hover/tap menu: opens on mouse hover (desktop) or tap, closes on outside tap. */
function usePopover() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const hover = {
    onPointerEnter: (e: RPointerEvent) => { if (e.pointerType === 'mouse') setOpen(true) },
    onPointerLeave: (e: RPointerEvent) => { if (e.pointerType === 'mouse') setOpen(false) }
  }
  return { open, setOpen, ref, hover }
}

/** Shows only the current theme; hover or tap to pick Light / Dark / Auto. */
/** Desktop web/Windows: bell next to "Shop open" with what needs the owner's attention. */
function NotifyMenu({ active, paperLow, paperN, blocked, onGo, onHelp }: { active: number; paperLow: boolean; paperN: number; blocked: boolean; onGo: (t: Tab) => void; onHelp?: () => void }) {
  const { t } = useI18n()
  const p = usePopover()
  const push = pushState()
  const notices = useNotices()
  const items: { icon: string; text: string; sub?: string; tab?: Tab; warn?: boolean; run?: () => void }[] = []
  if (blocked) items.push({ icon: 'alert', text: t('blockedTitle'), warn: true })
  for (const n of notices) {
    const title = n.kind === 'support' ? t('ntSupportTitle') : n.kind === 'expiring' ? t('ntExpTitle') : n.kind === 'nudge' ? t('ntNudgeTitle') : (n.title || t('ntAdminTitle'))
    const body = n.kind === 'support' || n.kind === 'admin' ? (n.body || '') : ''
    items.push({ icon: n.kind === 'support' ? 'mail' : n.kind === 'expiring' ? 'star' : 'bell', text: title, sub: body.length > 90 ? body.slice(0, 88) + '…' : body,
      tab: n.kind === 'expiring' ? 'plan' as Tab : undefined,
      run: () => { readNotice(n.id); if (n.kind === 'support') onHelp?.() } })
  }
  if (active > 0) items.push({ icon: 'orders', text: `${t('dActive')}: ${active}`, tab: 'orders' })
  if (paperLow) items.push({ icon: 'alert', text: t('paperLow', { n: paperN }), tab: 'settings', warn: true })
  // QA #40: the badge counts orders, not menu rows ("Active orders: 2" is 2, not 1)
  const badge = items.length + (active > 1 ? active - 1 : 0)
  if (push === 'blocked') items.push({ icon: 'bell', text: t('pushBlockedPc') })
  else if (push === 'pending') items.push({ icon: 'bell', text: t('pushNotReady') })
  return (
    <div className="pop-wrap notif-wrap" ref={p.ref}>
      <button type="button" className="bar-btn notif-btn" onClick={() => p.setOpen((v) => !v)} aria-label={t('notifTitle')} aria-expanded={p.open} title={t('notifTitle')}>
        <Icon name="bell" size={18} />
        {badge > 0 && <span className="notif-badge">{badge > 99 ? '99+' : badge}</span>}
      </button>
      {p.open && (
        <div className="pop-menu notif-menu" role="menu">
          <div className="pop-title">{t('notifTitle')}</div>
          {items.length === 0 && <p className="notif-none">{t('notifNone')}</p>}
          {items.map((x, i) => (
            <button key={i} type="button" role="menuitem" className={x.warn ? 'warn' : ''} disabled={!x.tab && !x.run}
              onClick={() => { x.run?.(); if (x.tab) onGo(x.tab); if (x.tab || x.run) p.setOpen(false) }}>
              <Icon name={x.icon} size={16} /> <span>{x.text}{x.sub && <small className="notif-sub">{x.sub}</small>}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Computer top bar: lock button with its own popup. PIN on: Lock now + timer / change / turn off. No PIN yet: set one right here. */
function LockMenu({ uid, enabled, onLock }: { uid: string; enabled: boolean; onLock: () => boolean }) {
  const { t } = useI18n()
  const p = usePopover()
  return (
    <div className="pop-wrap" ref={p.ref}>
      <button type="button" className="bar-btn lock-btn" onClick={() => p.setOpen((v) => !v)} aria-label={t('lockCardTitle')}
        aria-expanded={p.open} aria-haspopup="dialog" title={t('lockCardTitle')}>
        <Icon name="lock" size={18} />
      </button>
      {p.open && (
        <div className="pop-menu lock-menu" role="dialog" aria-label={t('lockCardTitle')}>
          <div className="pop-title">{t('lockCardTitle')}</div>
          {enabled && (
            <div className="lock-now-row">
              <button type="button" className="btn primary block lock-now" onClick={() => { p.setOpen(false); onLock() }}>
                <Icon name="lock" size={18} /> {t('lockNow')}
              </button>
            </div>
          )}
          <AppLockCard uid={uid} compact />
        </div>
      )}
    </div>
  )
}

function ThemeMenu() {
  const { t } = useI18n()
  const { pref, setTheme } = useTheme()
  const p = usePopover()
  const opts: { id: ThemePref; label: Key; icon: string }[] = [
    { id: 'light', label: 'themeLight', icon: 'sun' },
    { id: 'dark', label: 'themeDark', icon: 'moon' },
    { id: 'system', label: 'themeAuto', icon: 'auto' }
  ]
  const cur = opts.find((o) => o.id === pref) || opts[2]
  return (
    <div className="pop-wrap" ref={p.ref} {...p.hover}>
      <button type="button" className="bar-btn" onClick={() => p.setOpen((v) => !v)} aria-label={t('theme')} aria-expanded={p.open} title={t(cur.label)}>
        <Icon name={cur.icon} size={20} />
      </button>
      {p.open && (
        <div className="pop-menu" role="menu">
          <div className="pop-title">{t('theme')}</div>
          {opts.map((o) => (
            <button key={o.id} type="button" role="menuitemradio" aria-checked={pref === o.id} className={pref === o.id ? 'on' : ''}
              onClick={() => { setTheme(o.id); p.setOpen(false) }}>
              <Icon name={o.icon} size={16} /> <span>{t(o.label)}</span>{pref === o.id && <span className="pop-dot" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Shows only the current language; hover or tap to switch EN / हिंदी. */
function LangMenu() {
  const { lang, setLang, t } = useI18n()
  const p = usePopover()
  const opts: { id: 'en' | 'hi'; short: string; label: string }[] = [
    { id: 'en', short: 'EN', label: 'English' },
    { id: 'hi', short: 'हिं', label: 'हिंदी' }
  ]
  const cur = opts.find((o) => o.id === lang) || opts[0]
  return (
    <div className="pop-wrap" ref={p.ref} {...p.hover}>
      <button type="button" className="bar-btn lang-btn" onClick={() => p.setOpen((v) => !v)} aria-label={t('language')} aria-expanded={p.open}>
        {cur.short}
      </button>
      {p.open && (
        <div className="pop-menu" role="menu">
          <div className="pop-title">{t('language')}</div>
          {opts.map((o) => (
            <button key={o.id} type="button" role="menuitemradio" aria-checked={lang === o.id} className={lang === o.id ? 'on' : ''}
              lang={o.id} onClick={() => { setLang(o.id); p.setOpen(false) }}>
              <span>{o.label}</span>{lang === o.id && <span className="pop-dot" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Computer status bar: Help & support opens here as a popup (bottom right, above the bar). */
function HelpPopup({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="adm-notif-back help-pop-back no-print" onClick={onClose}>
      <div className="adm-notif help-pop" role="dialog" aria-modal="true" aria-label={t('supTitle')} onClick={(e) => e.stopPropagation()}>
        <div className="adm-notif-head">
          <b>{t('supTitle')}</b>
          <button type="button" className="menu-btn" onClick={onClose} aria-label={t('close')}><Icon name="x" size={20} /></button>
        </div>
        <div className="help-pop-body"><SupportCard /></div>
      </div>
    </div>
  )
}

/** Computer status bar: the UPI ID switcher, a popover right above the capsule (no backdrop).
    Picking an ID makes it active and closes it; add / remove keep it open. */
function UpiPopup({ shop, onSaved, anchor, onEnter, onLeave, onClose }: {
  shop: Shop; onSaved: (s: Shop) => void; anchor: HTMLElement | null; onEnter: () => void; onLeave: () => void; onClose: () => void
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const [right, setRight] = useState(12)
  useEffect(() => {
    const place = () => { if (anchor) setRight(Math.max(8, window.innerWidth - anchor.getBoundingClientRect().right)) }
    place()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const onDown = (e: PointerEvent) => {
      const el = e.target as Node
      if (ref.current?.contains(el) || anchor?.contains(el) || (el as Element).closest?.('[aria-modal="true"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', onDown)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('resize', place); document.removeEventListener('pointerdown', onDown) }
  }, [anchor, onClose])
  return (
    <div ref={ref} className="upi-pop no-print" role="dialog" aria-label={t('upiListTitle')} style={{ right }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <div className="upi-pop-head">
        <b>{t('upiListTitle')}</b>
        <button type="button" className="menu-btn" onClick={onClose} aria-label={t('close')}><Icon name="x" size={18} /></button>
      </div>
      <UpiIdsField shop={shop} onSaved={onSaved} bare onPicked={onClose} />
    </div>
  )
}

/** Shop photo in the top-right corner; its menu holds open/closed, language, settings and log out. */
function ProfileMenu({ shop, planChip, onSettings, onLogout }: {
  shop: Shop; planChip: ReactNode; onSettings?: () => void; onLogout: () => void
}) {
  const { t } = useI18n()
  const p = usePopover()
  return (
    <div className="pop-wrap" ref={p.ref} {...p.hover}>
      <button type="button" className="avatar-btn" onClick={() => p.setOpen((v) => !v)} aria-label={t('accountMenuA11y', { name: shop.name })} title={shop.name} aria-haspopup="menu" aria-expanded={p.open}>
        <ShopAvatar shop={shop} size={30} />
      </button>
      {p.open && (
        <div className="pop-menu profile-pop" role="menu">
          <div className="profile-head">
            <ShopAvatar shop={shop} size={40} />
            <div><strong title={shop.name}>{shop.name}</strong>{planChip}</div>
          </div>
          {onSettings && <button type="button" onClick={() => { p.setOpen(false); onSettings() }}><Icon name="settings" size={16} /> <span>{t('tabSettings')}</span></button>}
          <button type="button" className="danger-item" onClick={onLogout}><Icon name="logout" size={16} /> <span>{t('logout')}</span></button>
        </div>
      )}
    </div>
  )
}

export default function Dashboard() {
  // Phone/tablet: status bar (app) and Android browser bar match the grey top bar (#e6e1d6 / dark #070b09).
  // Phone width (below 1024px): the bottom bar and the coloured top strip only exist here.
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 1023.98px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023.98px)')
    const sync = () => {
      setNarrow(mq.matches)
      setTopColor(mq.matches ? { light: '#e6e1d6', dark: '#070b09' } : null)
    }
    sync()
    mq.addEventListener?.('change', sync)
    return () => { mq.removeEventListener?.('change', sync); setTopColor(null) }
  }, [])
  const { free_counter_limit: freeLimit } = useAppSettings()
  const { session, loading } = useSession()
  const { t, lang } = useI18n()
  const [menu, setMenu] = useState(false)
  // Shop PC app lock (PIN + idle timeout, this device only). The dashboard stays mounted under the lock.
  const appLock = useAppLock(session?.user.id)
  const [secOpen, setSecOpen] = useState(false)
  // Printer connection (Android app menu row, Windows app top-right button) opens as a popup on Orders.
  const [printersOpen, setPrintersOpen] = useState(false)
  const hasPrinterApi = !!desktopApi()
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    if (appLock.locked) el.setAttribute('inert', '')
    else el.removeAttribute('inert')
  })
  const [sb, setSbState] = useState<SbMode>(savedSidebar)
  const [sbMenu, setSbMenu] = useState(false)
  // QA #23/#37: "expand on hover" sidebar folds back after a tab is picked (the pointer is still over it), so it
  // no longer sits over the page it just opened (Plan cards, QR poster, Earnings); it opens again on the next hover.
  const [sbRest, setSbRest] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [upiOpen, setUpiOpen] = useState(false)
  const upiCapRef = useRef<HTMLButtonElement>(null)
  // UPI capsule: opens on click / tap or on mouse hover; hover-out closes after a short grace so the pointer can move into the popover
  const upiTimer = useRef<number | undefined>(undefined)
  const upiHover = {
    enter: () => { window.clearTimeout(upiTimer.current); setUpiOpen(true) },
    // a confirm / scanner dialog opened from the popover keeps it open
    leave: () => { window.clearTimeout(upiTimer.current); upiTimer.current = window.setTimeout(() => { if (!document.querySelector('[aria-modal="true"]')) setUpiOpen(false) }, 300) },
    open: () => { window.clearTimeout(upiTimer.current); setUpiOpen(true) },
  }
  const supUnread = useNotices().filter((n) => n.kind === 'support').length
  const setSb = (m: SbMode) => {
    setSbState(m)
    setSbMenu(false)
    try { localStorage.setItem('pq_sidebar', m) } catch { /* ignore */ }
  }
  // Swipe left on the open menu to close it (the menu and the dim follow the finger, like Receipto).
  const drawerRef = useRef<HTMLElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  const swipe = useRef<{ x: number; y: number; dx: number; t: number; v: number; horiz: boolean | null } | null>(null)
  const swipeRaf = useRef(0)
  function swipeStart(e: RTouchEvent) {
    const p = e.touches[0]
    swipe.current = { x: p.clientX, y: p.clientY, dx: 0, t: e.timeStamp, v: 0, horiz: null }
  }
  function swipeMove(e: RTouchEvent) {
    const s = swipe.current
    const el = drawerRef.current
    if (!s || !el) return
    const p = e.touches[0]
    const dx = p.clientX - s.x
    const dy = p.clientY - s.y
    if (s.horiz === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      s.horiz = Math.abs(dx) > Math.abs(dy)
      if (s.horiz) {
        el.style.transition = 'none'
        if (scrimRef.current) scrimRef.current.style.transition = 'none'
      }
    }
    if (!s.horiz) return
    const next = Math.min(0, dx)
    const dt = Math.max(1, e.timeStamp - s.t)
    s.v = (next - s.dx) / dt
    s.dx = next
    s.t = e.timeStamp
    // one style write per frame: touchmove can fire faster than the screen draws
    if (!swipeRaf.current) swipeRaf.current = requestAnimationFrame(() => {
      swipeRaf.current = 0
      const cur = swipe.current
      if (!cur || !drawerRef.current) return
      drawerRef.current.style.transform = `translate3d(${cur.dx}px,0,0)`
      const w = drawerRef.current.offsetWidth + 24
      if (scrimRef.current) scrimRef.current.style.opacity = String(Math.max(0, 1 + cur.dx / w))
    })
  }
  function swipeEnd() {
    const s = swipe.current
    const el = drawerRef.current
    swipe.current = null
    cancelAnimationFrame(swipeRaf.current)
    swipeRaf.current = 0
    if (!s || !el || !s.horiz) return
    el.style.transition = ''
    el.style.transform = ''
    if (scrimRef.current) { scrimRef.current.style.transition = ''; scrimRef.current.style.opacity = '' }
    // close on a long drag, or on a quick flick to the left
    if (s.dx < -Math.min(80, el.offsetWidth * 0.25) || (s.v < -0.5 && s.dx < -20)) setMenu(false)
  }
  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    window.addEventListener('keydown', onKey)
    document.body.classList.add('no-scroll')
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.classList.remove('no-scroll')
    }
  }, [menu])
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  // Orders viewer "Edit": open the file in the Edit tab
  useEffect(() => {
    const h = () => { setMenu(false); setParams({ tab: 'edit' }); window.scrollTo(0, 0) }
    const g = () => { setMenu(false); setParams({ tab: 'tools' }); window.scrollTo(0, 0) }
    window.addEventListener(EDIT_EVENT, h)
    window.addEventListener(TOOL_EVENT, g)
    return () => { window.removeEventListener(EDIT_EVENT, h); window.removeEventListener(TOOL_EVENT, g) }
  }, [setParams])
  const tabParam = (params.get('tab') as Tab) || 'orders'
  const [shop, setShop] = useState<Shop | null>(null)
  // Android app: new-order push notifications for this phone
  useEffect(() => { if (shop?.id) setupPush() }, [shop?.id])
  // true when the shop could not be loaded (no internet / server error). Never treat that as "no shop yet".
  const [loadErr, setLoadErr] = useState(false)
  const [counters, setCounters] = useState<Counter[]>([])
  // false until the v2 database update (supabase/migrations/2026-11-17-v2.sql) has been run
  const [v2, setV2] = useState(false)
  // Admin link in the drawer: shown only when the database says this account is an admin (v12).
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => {
    // v36: admin_status().admin (true before the 2-step code too, so the link leads to the code screen). Older SQL: is_admin().
    supabase.rpc('admin_status').then(({ data, error }) => {
      if (!error && data && typeof data === 'object') { setIsAdmin((data as { admin?: boolean }).admin === true); return }
      supabase.rpc('is_admin').then((r) => setIsAdmin(!r.error && r.data === true))
    })
  }, [])

  const loadCounters = useCallback(async (shopId: string) => {
    const { data, error } = await supabase.from('counters').select('*').eq('shop_id', shopId).order('created_at')
    if (error) {
      setV2(false)
      setCounters([])
    } else {
      setV2(true)
      setCounters((data || []) as Counter[])
    }
  }, [])

  const loadShop = useCallback(async () => {
    if (!session) return
    setLoadErr(false)
    let res: { data: unknown; error: unknown }
    try {
      res = await supabase.from('shops').select('*').eq('owner_id', session.user.id).maybeSingle()
    } catch (e) {
      res = { data: null, error: e }
    }
    const { data, error } = res
    if (error) {
      // Offline or server error: show the retry screen, never the setup form.
      setLoadErr(true)
      return
    }
    if (!data) {
      // No shop of its own: maybe this login is staff at a Plus shop (v17).
      const st = await supabase.rpc('my_staff_shop').then((r) => r, () => ({ data: null, error: true }))
      if (!st.error && st.data && typeof st.data === 'object') {
        setShop(st.data as Shop)
        if ((st.data as Shop).staff_active) void loadCounters((st.data as Shop).id)
      } else {
        // An admin-only login (no shop, not staff) goes to the admin panel, not "Create shop".
        const adm = await supabase.rpc('admin_status').then((r) => r, () => ({ data: null, error: true }))
        let admin = !adm.error && !!adm.data && typeof adm.data === 'object' && (adm.data as { admin?: boolean }).admin === true
        if (adm.error) admin = await supabase.rpc('is_admin').then((r) => !r.error && r.data === true, () => false)
        nav(admin ? '/admin' : '/setup', { replace: true })
      }
    } else {
      setShop(data as Shop)
      void loadCounters((data as Shop).id)
    }
  }, [session, nav, loadCounters])

  useEffect(() => {
    if (loading) return
    if (!session) nav('/login', { replace: true })
    else void loadShop()
  }, [session, loading, nav, loadShop])
  // v53: Android / Windows app reports its version (Admin -> App versions). Web reports nothing.
  useEffect(() => { if (session) void reportAppVersion() }, [session])

  // Coming back online after a failed load: try again by itself.
  useEffect(() => {
    if (!loadErr) return
    const on = () => void loadShop()
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [loadErr, loadShop])

  async function toggleOpen() {
    if (!shop) return
    const { data, error } = await supabase.from('shops').update({ is_open: !shop.is_open }).eq('id', shop.id).select().single()
    if (!error && data) setShop(data as Shop)
  }

  const [activeCount, setActiveCount] = useState<number | null>(null)

  // Paper stock (v23, owner only): re-read after order changes, since marking Done takes sheets off in the DB.
  const paperOn = useRef(false)
  paperOn.current = !!shop && !shop.staff && shop.paper_sheets !== null && shop.paper_sheets !== undefined
  const refreshPaper = useCallback(async (shopId: string) => {
    if (!paperOn.current) return
    const { data, error } = await supabase.from('shops').select('paper_sheets, paper_low_at, paper_alerted_at').eq('id', shopId).maybeSingle()
    if (!error && data) setShop((s) => (s && s.id === shopId ? { ...s, ...(data as Partial<Shop>) } : s))
  }, [])
  const paperLow = paperOn.current && Number(shop?.paper_sheets) < Number(shop?.paper_low_at ?? 200)
  // Browser fallback for the low-paper push: one notification per alert, only when this tab is in the background.
  useEffect(() => {
    const at = shop?.paper_alerted_at
    if (!paperLow || !at) return
    try {
      if (localStorage.getItem('pq-paper-alert') === at) return
      localStorage.setItem('pq-paper-alert', at)
    } catch { /* ignore */ }
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification(t('paperTitle'), { body: t('paperLow', { n: Number(shop?.paper_sheets) }), tag: 'paper-low' }) } catch { /* ignore */ }
    }
  }, [paperLow, shop?.paper_alerted_at]) // eslint-disable-line react-hooks/exhaustive-deps
  const [appVer] = useState(() => {
    try {
      const v = nativeBridge()?.appVersion?.() || (navigator.userAgent.match(/PrintQR\/(\d[\d.]*)/i) || [])[1] || ''
      return (v ? 'v' + v + ' · ' : 'Web · ') + 'build ' + __BUILD__
    } catch { return 'build ' + __BUILD__ }
  })

  const [loggingOut, setLoggingOut] = useState(false)
  async function logout() {
    if (!await askConfirm(t('logoutAsk'), { icon: 'logout', ok: t('logout') })) return
    setLoggingOut(true)
    // Slow net must not keep the user waiting: each step gets a time cap, then the local session is cleared anyway.
    const cap = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))])
    await cap(removePush().catch(() => {}), 1500)
    const done = await cap(supabase.auth.signOut().then(() => true, () => false), 1500)
    if (done !== true) await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    nav('/', { replace: true })
  }

  if (!shop && loadErr) {
    return (
      <div className="app-page">
        <TopBar to={null} wide lang={false} />
        <div className="page">
          <div className="card empty" role="alert">
            <span className="state-icon" aria-hidden="true"><Icon name="wifi" size={28} /></span>
            <strong>{t('netOffTitle')}</strong>
            <p className="muted small">{t('netOffSub')}</p>
            <button type="button" className="btn primary lg" onClick={() => void loadShop()}>{t('netRetry')}</button>
          </div>
        </div>
      </div>
    )
  }

  if (!shop) {
    return (
      <DashSkeleton tab={isTab(tabParam) ? tabParam : 'orders'} />
    )
  }

  // Staff login (Plus, v17): Orders only. No billing, settings, rates, QR or admin.
  const staff = !!shop.staff
  const tab: Tab = staff ? 'orders' : tabParam
  if (staff && !shop.staff_active) {
    return (
      <div className="app-page">
        <TopBar to={null} wide />
        <div className="page">
          <div className="card empty" role="alert">
            <span className="state-icon" aria-hidden="true"><Icon name="lock" size={28} /></span>
            <strong>{t('staffPausedTitle', { name: shop.name })}</strong>
            <p className="muted small">{t('staffPausedSub')}</p>
            <button type="button" className="btn danger lg" onClick={logout}><Icon name="logout" size={18} /> {t('logout')}</button>
          </div>
        </div>
      </div>
    )
  }
  // Before the v3 database update there are no plans: no ads, no locks (old behaviour).
  const ready = plansReady(shop)
  const pro = shopIsPro(shop)
  const plus = shopIsPlus(shop)
  const free = ready && !pro
  const planLabel = plus ? t('planPlus') : pro ? t('planPro') : t('planFree')
  // New counters allowed: Free = admin setting, Pro = 2, Plus = no limit.
  const counterLimit = free ? freeLimit : ready && !plus ? PRO_COUNTER_LIMIT : Infinity
  // Free shops can use only the first freeLimit counters (admin setting; the rest show a lock).
  const usable = free ? counters.slice(0, freeLimit) : counters
  const goPlan = () => setParams({ tab: 'plan' })

  const current = TABS.find((x) => x.id === tab) || TABS[0]
  // Only below 1024px: at desktop width the bar is hidden (.m-only), so the drawer must keep every tab.
  const bottomNav = ON_ANDROID && !staff && narrow
  // Android phone menu (app + Android web) uses the grouped-card rows (drw2); computer keeps the sidebar.
  const rich = ON_ANDROID && narrow
  let richN = 0
  const richRow = (key: string, icon: string, label: string, sub: string, onClick: () => void, on = false, trail?: ReactNode, badge = 0) => (
    <button key={key} type="button" className={`drw2-row${on ? ' on' : ''}`} style={{ '--n': richN++ } as CSSProperties}
      aria-current={on ? 'page' : undefined} onClick={onClick}>
      <span className="drw2-ic"><Icon name={icon} size={20} stroke={1.75} />{badge > 0 && <b className="drw2-badge" aria-hidden="true">{badge}</b>}</span>
      <span className="drw2-tx"><b>{label}</b><small>{sub}</small></span>
      {trail ?? <Icon name="chevr" size={16} className="drw2-chev" />}
    </button>
  )
  // Android phone: Settings is a grouped list; ?s=<key> opens one section as its own page (back button returns).
  const setSub = params.get('s')
  // Settings profile card: the signed-in account's email, else its phone (phone-OTP accounts)
  const profileAccount = session?.user.email || accountPhone(session?.user) || ''
  // In the app the bottom bar holds BOTTOM, so the drawer keeps only the rest (Rates, Plan).
  const nav_ = staff ? [{ group: 'navShop' as Key, items: ['orders' as Tab] }]
    : bottomNav ? NAV.map((g) => ({ ...g, items: g.items.filter((id) => !BOTTOM.includes(id)) })).filter((g) => g.items.length)
    : NAV
  const go = (id: Tab) => {
    setMenu(false)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    setParams({ tab: id })
    window.scrollTo(0, 0)
  }
  const openPrinters = () => { setMenu(false); if (tab !== 'orders') setParams({ tab: 'orders' }); setPrintersOpen(true) }
  // Lock now; with no PIN yet, open the App lock settings instead.
  const lockNow = () => {
    setMenu(false)
    if (appLock.lock()) return
    if (staff) return setSecOpen(true)
    if (bottomNav) setParams({ tab: 'settings', s: 'lock' })
    else setParams({ tab: 'settings' })
    setTimeout(() => document.getElementById('app-lock')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)
  }
  const openToggle = (
    <button type="button" className={`toggle ${shop.is_open ? 'is-open' : 'is-closed'}`} onClick={toggleOpen} aria-pressed={shop.is_open}>
      <span className="toggle-dot" />
      <span className="toggle-label">{shop.is_open ? t('shopOpen') : t('shopClosed')}</span>
    </button>
  )

  return (
    <>
    <div ref={rootRef} className={`app-page dash sb-${sb}${sbMenu ? ' sb-pinned' : ''}${sbRest && sb === 'hover' ? ' sb-rest' : ''}${menu ? ' menu-open' : ''}${bottomNav ? ' has-bnav' : ''}${appLock.locked ? ' app-locked' : ''}`}
      onClick={unlockAudio} aria-hidden={appLock.locked || undefined}>
      {loggingOut && (
        <div className="cf-back" role="status" aria-live="polite">
          <div className="cf-box cf-busy"><span className="spinner dark" aria-hidden="true" /> {t('loggingOut')}</div>
        </div>
      )}
      <header className="topbar dash-bar no-print">
        <div className="topbar-in wide">
          <button type="button" className="menu-btn" onClick={() => setMenu(true)} aria-label={t('menu')} aria-expanded={menu}>
            <Icon name="menu" size={24} />
          </button>
          {/* Desktop web/Windows: logo in the top-left corner, above the icon bar */}
          {!IN_APP && <span className="bar-logo"><LogoMark size={28} /></span>}
          {/* Android app only: animated print-shop story in the empty space of the phone bar */}
          {IN_APP && <BarStory />}
          {/* Phone/tablet: current page as a Supabase-style tab on the right of the bar */}
          <div className="bar-tab m-only" aria-current="page">
            <Icon name={current.icon} size={16} />
            <span>{t(current.label)}</span>
          </div>
          <div className="bar-title d-only">
            {/* Desktop web/Windows: current page as a tab that flows into the page panel (like the app's bar-tab) */}
            <div className="bar-dtab" aria-current="page">
              <Icon name={current.icon} size={16} />
              <h1>{t(current.label)}</h1>
            </div>
          </div>
          <div className="bar-actions d-only">
            {!staff && openToggle}
            {hasPrinterApi && (
              <button type="button" className="bar-btn printers-btn" onClick={openPrinters} title={t('dpMenu')} aria-label={t('dpMenu')} aria-haspopup="dialog">
                <Icon name="orders" size={18} />
              </button>
            )}
            {!IN_APP && <NotifyMenu active={activeCount ?? 0} paperLow={!!paperLow} paperN={Number(shop.paper_sheets)} blocked={!!shop.blocked} onGo={go} onHelp={staff ? undefined : () => setHelpOpen(true)} />}
            {session && <LockMenu uid={session.user.id} enabled={appLock.enabled} onLock={appLock.lock} />}
            <LangMenu />
            <ThemeMenu />
            <ProfileMenu shop={shop} onSettings={staff ? undefined : () => go('settings')} onLogout={logout}
              planChip={staff ? <span className="plan-chip">{t('staffChip')}</span> : ready ? <span className={`plan-chip${pro ? ' is-pro' : ''}`}>{planLabel}</span> : null} />
          </div>
        </div>
      </header>

      <div className="drawer-scrim no-print" ref={scrimRef} onClick={() => setMenu(false)} aria-hidden="true" />
      <aside className="drawer no-print" aria-label={t('menu')} ref={drawerRef} onMouseLeave={() => setSbRest(false)}
        onTouchStart={swipeStart} onTouchMove={swipeMove} onTouchEnd={swipeEnd} onTouchCancel={swipeEnd}>
        <div className="drawer-head">
          <ShopAvatar shop={shop} size={44} />
          <div className="drawer-title">
            <strong>{shop.name}</strong>
            {shop.address && <span className="drawer-sub m-only">{shop.address}</span>}
            {staff ? <span className="plan-chip">{t('staffChip')}</span> : ready && <span className={`plan-chip${pro ? ' is-pro' : ''}`}>{planLabel}</span>}
          </div>
          <button type="button" className="drawer-close" onClick={() => setMenu(false)} aria-label={t('close')}>
            <Icon name="x" size={24} />
          </button>
        </div>
        {rich ? (
          /* Android phone (app + Android web): grouped cards with an icon tile, a hint line and a chevron.
             Head and foot stay as they were (user 2026-11-29, print-menu.html). */
          <nav className="drawer-nav drw2">
            {nav_.map((g) => (
              <div className="drawer-group" key={g.group}>
                <div className="drawer-label">{t(g.group)}</div>
                <div className="drw2-list">
                  {g.items.map((id) => {
                    const x = TABS.find((y) => y.id === id)!
                    const up = id === 'plan' && ready && !pro
                    return richRow(id, x.icon, t(x.label), id === 'plan' ? t('navSubPlan', { plan: planLabel }) : t(SUBS[id]), () => go(id), tab === id,
                      up ? <span className="drw2-up">{t('navUpgrade')}</span> : undefined,
                      id === 'orders' && !!activeCount ? activeCount : 0)
                  })}
                </div>
              </div>
            ))}
            {/* Device tools get their own group (user 2026-11-29: not under Business) */}
            <div className="drawer-group">
              <div className="drawer-label">{t('navApp')}</div>
              <div className="drw2-list">
                {hasPrinterApi && !staff && richRow('printers', 'orders', t('dpMenu'), t('navSubPrinters'), openPrinters)}
                {richRow('lock', 'lock', t('lockNow'), t('navSubLock'), lockNow)}
                {staff && richRow('sec', 'shield', t('secTitle'), t('navSubSec'), () => { setMenu(false); setSecOpen(true) })}
              </div>
            </div>
            {staff && (
              <div className="drawer-group"><div className="drw2-list">{richRow('logout', 'logout', t('logout'), t('navSubLogout'), logout)}</div></div>
            )}
            {isAdmin && !staff && (
              <div className="drawer-group">
                <div className="drawer-label">{t('navAdmin')}</div>
                <div className="drw2-list">{richRow('admin', 'shield', t('admTitle'), t('navSubAdmin'), () => { setMenu(false); nav('/admin') })}</div>
              </div>
            )}
          </nav>
        ) : (
        <nav className="drawer-nav">
            {nav_.map((g) => (
              <div className="drawer-group" key={g.group}>
                <div className="drawer-label">{t(g.group)}</div>
                {g.items.map((id) => {
                  const x = TABS.find((y) => y.id === id)!
                  return (
                    <button key={id} type="button" className={`drawer-item${tab === id ? ' on' : ''}${id === 'orders' && activeCount ? ' has-fold' : ''}`}
                      aria-current={tab === id ? 'page' : undefined} title={t(x.label)} onClick={() => { go(id); if (sb === 'hover') setSbRest(true) }}>
                      <Icon name={x.icon} size={22} />
                      <span>{t(x.label)}</span>
                      {id === 'orders' && !!activeCount && <FoldCorner n={activeCount} corner="tr" size={34} />}
                      {id === 'orders' && !!activeCount && <b className="dock-badge" aria-hidden="true">{activeCount}</b>}
                    </button>
                  )
                })}
              </div>
            ))}
            <div className="drawer-group">
              {/* Computer: the lock lives in the top bar (popup), so the sidebar doesn't repeat it */}
              <button type="button" className="drawer-item m-only" title={t('lockNow')} onClick={lockNow}>
                <Icon name="lock" size={22} />
                <span>{t('lockNow')}</span>
              </button>
              {staff && (
                <button type="button" className="drawer-item" title={t('secTitle')} onClick={() => { setMenu(false); setSecOpen(true) }}>
                  <Icon name="shield" size={22} />
                  <span>{t('secTitle')}</span>
                </button>
              )}
            </div>
            {staff && (
              <div className="drawer-group">
                <button type="button" className="drawer-item" onClick={logout}>
                  <Icon name="logout" size={22} />
                  <span>{t('logout')}</span>
                </button>
              </div>
            )}
            {isAdmin && !staff && (
              <div className="drawer-group">
                <div className="drawer-label">{t('admTitle')}</div>
                <button type="button" className="drawer-item" onClick={() => { setMenu(false); nav('/admin') }}>
                  <Icon name="shield" size={22} />
                  <span>{t('admTitle')}</span>
                </button>
              </div>
            )}
          </nav>
        )}
        {/* Phone/tablet only (hidden at >=1024px): the original drawer footer */}
        <div className="drawer-foot m-only">
          <div className="drawer-foot-row">
            {!staff && openToggle}
            <LangToggle />
          </div>
          <ThemeToggle />
        </div>
        <div className="sb-control">
          {sbMenu && (
            <div className="sb-pop" role="menu">
              <div className="sb-pop-title">{t('sbControl')}</div>
              {(['expanded', 'collapsed', 'hover'] as SbMode[]).map((m) => (
                <button key={m} type="button" role="menuitemradio" aria-checked={sb === m} className={sb === m ? 'on' : ''} onClick={() => setSb(m)}>
                  <span className="sb-dot" />{t(m === 'expanded' ? 'sbExpanded' : m === 'collapsed' ? 'sbCollapsed' : 'sbHover')}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="sb-btn" onClick={() => setSbMenu((v) => !v)} aria-label={t('sbControl')} aria-expanded={sbMenu} title={t('sbControl')}>
            <Icon name={sb === 'expanded' ? 'sbClose' : 'sbOpen'} size={18} />
          </button>
        </div>
      </aside>

      {/* Desktop web + Windows app only (CSS hides it below 1024px and in the Android app): VS Code style status bar */}
      {!IN_APP && (
        <footer className="dash-status no-print" aria-label={t('menu')}>
          <span className="status-cap">{t('dActive')}: {activeCount ?? 0}</span>
          {/* Orders puts its "Finished / cancelled" toggle here, right after Active orders */}
          <span id="status-mid" className="status-mid" />
          {/* Pro / Plus: the active UPI ID sits on the right of the computer status bar; tap to switch or add (Settings keeps it on phones) */}
          {!staff && ready && pro && (
            <button ref={upiCapRef} type="button" className={`end status-help status-upi${upiOpen ? ' on' : ''}`} aria-expanded={upiOpen} aria-haspopup="dialog"
              onClick={() => upiHover.open()} onMouseEnter={() => upiHover.enter()} onMouseLeave={() => upiHover.leave()}>
              <span aria-hidden="true">₹</span> <span>{shop.upi_id || t('upiStatusAdd')}</span>
            </button>
          )}
          {!staff && (
            <button type="button" className={`${ready && pro ? '' : 'end '}status-help`} onClick={() => setHelpOpen(true)} title={t('supTitle')} aria-label={t('supTitle')}>
              <Icon name="mail" size={14} /> <span>{t('supTitle')}</span>{supUnread > 0 && <i className="status-dot" aria-hidden="true" />}
            </button>
          )}
          {!staff && ready && <span className="status-cap">{planLabel}</span>}
        </footer>
      )}
      {!IN_APP && !staff && helpOpen && <HelpPopup onClose={() => setHelpOpen(false)} />}
      {!IN_APP && !staff && upiOpen && <UpiPopup shop={shop} onSaved={setShop} anchor={upiCapRef.current} onEnter={upiHover.enter} onLeave={upiHover.leave} onClose={() => { window.clearTimeout(upiTimer.current); setUpiOpen(false) }} />}

      <div className="page wide dash-main">
        <AppDownloadBanner />
        {!staff && <ShopNotices onPlan={goPlan} />}
        {shop.blocked && (
          <div className="notice error" role="alert">
            <strong>{t('blockedTitle')}</strong> {t('blockedBody')}{shop.blocked_reason ? ` ${t('blockedReason', { r: shop.blocked_reason })}` : ''}
          </div>
        )}
        {paperLow && tab !== 'settings' && (
          <div className="notice error paper-banner" role="alert">
            <Icon name="alert" size={18} /> <strong>{t('paperLow', { n: Number(shop.paper_sheets) })}</strong>
            <button type="button" className="btn small" onClick={() => go('settings')}>{t('paperUpdate')}</button>
          </div>
        )}
        {tab === 'orders' && <Orders shop={shop} counters={counters} onCount={setActiveCount} autoPrintAllowed={!ready || pro} onUpgrade={staff ? undefined : goPlan} onPaper={() => void refreshPaper(shop.id)} printersOpen={printersOpen} onPrintersClose={() => setPrintersOpen(false)} />}
        {ready && !plus && !staff && tab === 'orders' && <AdSlot className="dash-ad" />}
        {tab === 'rates' && <RatesTab shop={shop} v2={v2} passportLocked={free} onUpgrade={goPlan} onSaved={setShop} />}
        {tab === 'qr' && (
          <QrTab shop={shop} counters={usable} counterId={params.get('c') || ''} pro={pro} free={free} plus={!ready || plus} onUpgrade={goPlan} onSaved={setShop}
            onCounter={(c) => setParams(c ? { tab: 'qr', c } : { tab: 'qr' }, { replace: true })} />
        )}
        {tab === 'edit' && (
          <Suspense fallback={<EditorSkel />}>
            <Editor />
          </Suspense>
        )}
        {tab === 'tools' && (
          <Suspense fallback={<EditorSkel />}>
            <Tools />
          </Suspense>
        )}
        {tab === 'report' && <Report shop={shop} onUpgrade={goPlan} v2={rich} onQr={() => go('qr')} />}
        {tab === 'settings' && bottomNav && !setSub && (
          <SettingsHub plus={!ready || plus} free={ready && free} onOpen={(k) => setParams({ tab: 'settings', s: k })} onPlan={goPlan} onLogout={logout}
            version={appVer ? 'PrintQR ' + appVer : ''}
            profile={<ProfileCard shop={shop} account={profileAccount} onEdit={() => setParams({ tab: 'settings', s: 'shop' })} />} />
        )}
        {tab === 'settings' && (!bottomNav || setSub) && (
          <>
            {bottomNav && (
              <button type="button" className="set-back" onClick={() => nav(-1)}><Icon name="chevl" size={22} /> {t('tabSettings')}</button>
            )}
            {!bottomNav && (
              <ProfileCard shop={shop} account={profileAccount} onEdit={() => {
                const el = document.getElementById('shop-details')
                el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                el?.querySelector<HTMLInputElement>('input[name="shop-name"]')?.focus({ preventScroll: true })
              }} />
            )}
            {(!bottomNav || setSub === 'shop') && <Settings shop={shop} onSaved={setShop} onUpgrade={goPlan} />}
            {(!bottomNav || setSub === 'hours') && <HoursCard shop={shop} onSaved={setShop} />}
            {(!bottomNav || setSub === 'paper') && <PaperCard shop={shop} onSaved={setShop} />}
            {(!bottomNav || setSub === 'brand') && <BrandCard shop={shop} plus={!ready || plus} onSaved={setShop} onUpgrade={goPlan} />}
            {(!bottomNav || setSub === 'staff') && <StaffCard shop={shop} plus={!ready || plus} onUpgrade={goPlan} />}
            {(!bottomNav || setSub === 'counters') && <CountersCard shop={shop} counters={counters} usable={usable.length} locked={free} limit={counterLimit} needPlus={pro} v2={v2}
              onChanged={() => loadCounters(shop.id)} onUpgrade={goPlan}
              onShowQr={(c) => setParams({ tab: 'qr', c })} />}
            {(!bottomNav || setSub === 'lock') && session && <div className="m-only"><AppLockCard uid={session.user.id} /></div>}
            {(!bottomNav || setSub === 'devices') && <DevicesCard />}
            {(!bottomNav || setSub === 'support') && !staff && <div className={IN_APP ? undefined : 'm-only'}><SupportCard /></div>}
          </>
        )}
        {tab === 'settings' && !bottomNav && (
          <>
            <button type="button" className="btn danger block lg logout-btn m-only" onClick={logout}><Icon name="logout" size={18} /> {t('logout')}</button>
            {appVer && <p className="app-version">PrintQR {appVer}{isAdmin
              ? (pushStatus() ? ' · push: ' + pushStatus() : '')
              : ({ on: ' · ' + t('pushOn'), blocked: ' · ' + t('pushBlocked'), pending: ' · ' + t('pushNotReady'), '': '' } as const)[pushState()]}</p>}
          </>
        )}
        {tab === 'plan' && <PlanTab shop={shop} email={session?.user.email || undefined} contact={accountPhone(session?.user)} onChanged={loadShop} />}
      </div>

      {bottomNav && (
        <nav className="bnav m-only no-print" aria-label={t('menu')}>
          {BOTTOM.map((id) => {
            const x = TABS.find((y) => y.id === id)!
            return (
              <button key={id} type="button" className={`bnav-item${id === 'orders' ? ' bnav-main' : ''}${tab === id ? ' on' : ''}`}
                aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}>
                <span className="bnav-ic">
                  <Icon name={x.icon} size={id === 'orders' ? 26 : 22} />
                  {id === 'orders' && !!activeCount && <span className="bnav-badge">{activeCount > 99 ? '99+' : activeCount}</span>}
                </span>
                <span className="bnav-lbl">{t(x.label)}</span>
              </button>
            )
          })}
        </nav>
      )}
    </div>
    {appLock.locked && session && <LockOverlay uid={session.user.id} shopName={shop.name} onUnlock={appLock.unlock} />}
    {secOpen && !appLock.locked && session && (
      <div className="cf-back sec-back" role="dialog" aria-modal="true" aria-label={t('secTitle')} onClick={(e) => { if (e.target === e.currentTarget) setSecOpen(false) }}>
        <div className="sec-sheet">
          <div className="sec-head">
            <strong>{t('secTitle')}</strong>
            <button type="button" className="drawer-close" onClick={() => setSecOpen(false)} aria-label={t('close')}><Icon name="x" size={22} /></button>
          </div>
          <AppLockCard uid={session.user.id} />
          <DevicesCard />
        </div>
      </div>
    )}
    </>
  )
}

/* ------------------------------------------------------------------ */

const NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: Key }>> = {
  received: { to: 'printing', label: 'actStart' },
  printing: { to: 'ready', label: 'actReady' },
  ready: { to: 'done', label: 'actDone' }
}

const STATUS_TEXT: Record<OrderStatus, Key> = {
  uploading: 'dst_uploading',
  received: 'dst_received',
  printing: 'dst_printing',
  ready: 'dst_ready',
  done: 'dst_done',
  cancelled: 'dst_cancelled'
}

/** Order time in the shop's language (QA #44: Hindi showed "am/pm"). */
function timeText(iso: string, lang = 'en') {
  return new Date(iso).toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN', { hour: 'numeric', minute: '2-digit' })
}

const FILTER_KEY = 'pq_counter_filter'
/** 'all', 'none' (orders from the main QR, no counter) or a counter id */
function matchesCounter(o: Order, filter: string) {
  if (filter === 'all') return true
  if (filter === 'none') return !o.counter_id
  return o.counter_id === filter
}

function Orders({ shop, counters, onCount, canPrint = true, autoPrintAllowed = false, onUpgrade, onPaper, printersOpen = false, onPrintersClose }: {
  shop: Shop; counters: Counter[]; onCount?: (n: number) => void; canPrint?: boolean; printersOpen?: boolean; onPrintersClose?: () => void
  /** Auto-print new orders (Windows app) is Pro / Plus; manual direct print is free. */
  autoPrintAllowed?: boolean
  onUpgrade?: () => void
  /** Orders changed (maybe one became Done): re-read the paper stock (v23). */
  onPaper?: () => void
}) {
  const { t, tn, te, lang } = useI18n()
  const [orders, setOrders] = useState<Order[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilterState] = useState<string>(() => localStorage.getItem(FILTER_KEY) || 'all')
  function setFilter(f: string) {
    setFilterState(f)
    try {
      localStorage.setItem(FILTER_KEY, f)
    } catch {
      /* ignore */
    }
  }
  // A saved filter for a counter that was deleted falls back to all orders.
  const activeFilter = filter === 'all' || filter === 'none' || counters.some((c) => c.id === filter) ? filter : 'all'
  const filterRef = useRef(activeFilter)
  filterRef.current = activeFilter
  const [showDone, setShowDone] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [newNote, setNewNote] = useState<string | null>(null)
  useEffect(() => {
    if (!newNote) return
    const id = window.setTimeout(() => setNewNote(null), 10000)
    return () => window.clearTimeout(id)
  }, [newNote])
  // Windows app: print straight to a printer (free on every plan).
  const desk = canPrint ? desktopApi() : null
  // Start printing (Pro / Plus, Windows app): the tap also sends the order's files to the printer.
  const startPrints = !!desk && autoPrintAllowed
  const [printers, setPrinters] = useState<DesktopPrinter[]>([])
  const [printer, setPrinterState] = useState(savedPrinter)
  const [printingId, setPrintingId] = useState<string | null>(null)
  // Android app: finding Wi-Fi / USB printers takes a few seconds; Refresh and "Add by IP" live next to the list.
  const [scanning, setScanning] = useState(false)
  const [ipOpen, setIpOpen] = useState(false)
  const [ip, setIp] = useState('')
  const [ipBusy, setIpBusy] = useState(false)
  const scan = useCallback(() => {
    if (!desk) return
    setScanning(true)
    desk.printers().then(setPrinters).catch(() => setPrinters([])).finally(() => setScanning(false))
  }, [desk])
  useEffect(() => { scan() }, [scan])
  async function addIp(e: FormEvent) {
    e.preventDefault()
    if (!desk?.addPrinter || !ip.trim() || ipBusy) return
    setIpBusy(true)
    const r = await desk.addPrinter(ip.trim()).catch(() => ({ ok: false as const, printer: undefined, error: 'bridge' }))
    setIpBusy(false)
    if (r.ok && r.printer) {
      const p = r.printer
      setPrinters((l) => (l.some((x) => x.name === p.name) ? l : [...l, p]))
      setPrinterState(p.name); savePrinter(p.name)
      setIp(''); setIpOpen(false); setErr(null)
    } else setErr(t(r.error === 'bad_ip' ? 'dpBadIp' : 'dpIpNotFound'))
  }
  const printErr = (code?: string) => t(code === 'no_printer' ? 'dpNoPrinter' : code === 'usb_permission' ? 'dpUsbAllow'
    : code === 'unsupported_printer' ? 'dpUnsupported' : code === 'printer_offline' ? 'dpOffline' : 'dpFail')
  const known = useRef<Set<string> | null>(null)
  // Keep the latest translators in refs so the realtime subscription does not restart on language change.
  const tRef = useRef(t)
  const teRef = useRef(te)
  tRef.current = t
  teRef.current = te
  const paperRef = useRef(onPaper)
  paperRef.current = onPaper

  const load = useCallback(async (retry = true): Promise<void> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoaded(true)
      return setErr(tRef.current('errOffline'))
    }
    const since = new Date(Date.now() - 36 * 3600 * 1000).toISOString()
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_files(*)')
      .eq('shop_id', shop.id)
      .neq('status', 'uploading')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
    if (error) {
      setLoaded(true)
      // Expired login after being offline: refresh it once and load again instead of showing a raw database error.
      if (isAuthError(error) && retry && (await recoverSession())) return load(false)
      return setErr(teRef.current(error))
    }
    const list = (data || []) as Order[]
    const ids = new Set(list.map((o) => o.id))
    if (known.current) {
      // Ring only for orders this screen shows (counter filter, saved per device)
      const f = filterRef.current
      const fresh = list.filter((o) => o.status === 'received' && !known.current!.has(o.id) && matchesCounter(o, f))
      if (fresh.length) {
        ding()
        // QA #40: a visible note too (the sound may be blocked until the page was tapped once)
        setNewNote(fresh.length === 1
          ? tRef.current('newOrderToast', { token: fresh[0].token })
          : tRef.current('newOrdersToast', { n: fresh.length, tokens: fresh.map((o) => '#' + o.token).join(', ') }))
        if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
          new Notification(tRef.current('newOrderNotif', { token: fresh[0].token }), {
            body: `${fresh[0].customer_name || tRef.current('customer')} · ${rupees(Number(fresh[0].total))}`
          })
        }
      }
    }
    known.current = ids
    setOrders(list)
    setLoaded(true)
    setErr(null)
    paperRef.current?.()
  }, [shop.id])

  useEffect(() => {
    void load()
    const ch = supabase
      .channel('orders-' + shop.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `shop_id=eq.${shop.id}` }, () => void load())
      .subscribe()
    const timer = setInterval(() => void load(), 30000) // safety net if realtime drops
    // Back online: refresh the login first, then load the orders again by themselves.
    const onOnline = () => { void supabase.auth.refreshSession().catch(() => null).finally(() => void load()) }
    window.addEventListener('online', onOnline)
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
      void supabase.removeChannel(ch)
    }
  }, [shop.id, load])

  async function setStatus(o: Order, status: OrderStatus) {
    setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, status } : x)))
    const { error } = await supabase.from('orders').update({ status, updated_at: new Date().toISOString() }).eq('id', o.id)
    if (error) {
      setErr(te(error))
      void load()
    }
  }

  async function openFile(path: string) {
    // Windows app: a blank pop-up is refused there, and the old fallback then replaced the dashboard itself
    // with the file (no way back). Open the file in its own window once the link is ready.
    if ((window as unknown as { PQDesktop?: unknown }).PQDesktop) {
      const { data, error } = await supabase.storage.from('uploads').createSignedUrl(path, 600)
      if (error || !data) return setErr(error ? te(error) : t('fileOpenFail'))
      window.open(data.signedUrl, '_blank', 'noopener')
      return
    }
    const w = window.open('', '_blank')
    // The customer's file page must not reach back into the dashboard (window.opener), audit 2026-12-02.
    if (w) try { w.opener = null } catch { /* app wrappers return a stand-in window */ }
    const { data, error } = await supabase.storage.from('uploads').createSignedUrl(path, 600)
    if (error || !data) {
      w?.close()
      return setErr(error ? te(error) : t('fileOpenFail'))
    }
    if (w) w.location.href = data.signedUrl
    else window.location.href = data.signedUrl
  }

  async function printOne(o: Order, f: OrderFile): Promise<boolean> {
    if (!desk) return false
    const { data, error } = await supabase.storage.from('uploads').createSignedUrl(f.storage_path, 300)
    if (error || !data) {
      setErr(error ? te(error) : t('fileOpenFail'))
      return false
    }
    const r = await desk.print({
      url: data.signedUrl,
      name: f.file_name,
      // Passport / ID card sheets: the PDF already has every sheet; print it `copies` times, one side, never scaled.
      copies: Math.max(1, Number(f.copies) || 1),
      color: f.item_kind === 'passport' ? true : !!f.color,
      duplex: f.item_kind === 'passport' || f.item_kind === 'idcard' ? false : !!f.duplex,
      pages: f.item_kind === 'passport' || f.item_kind === 'idcard' ? null : f.page_range,
      kind: f.item_kind || 'print',
      printer
    }).catch(() => ({ ok: false }))
    if (!r.ok) {
      const d = (r as { detail?: string }).detail
      // The printer's own answer, small, so a screenshot tells us what it takes.
      setErr(printErr((r as { error?: string }).error) + (d ? ` [${d.slice(0, 300)}]` : ''))
    }
    return r.ok
  }

  async function printDirect(o: Order, files: OrderFile[], claimed = false) {
    if (!desk || printingId) return
    setErr(null)
    if (!claimed) setInfo(null)
    setPrintingId(files.length === 1 ? files[0].id : o.id)
    let ok = true
    for (const f of files) {
      if (!(await printOne(o, f))) { ok = false; break }
    }
    setPrintingId(null)
    if (ok) {
      setInfo(t('dpSent', { token: o.token }))
      // Start printing (Pro / Plus): every file went to the printer, so the order is Ready for the customer
      // and the card only offers Handed over.
      if (claimed) void setStatus(o, 'ready')
      else if (o.status === 'received') void setStatus(o, 'printing')
    } else if (claimed) {
      // Nothing (or not everything) reached the printer: put the order back so it can be started again.
      setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, status: 'received' } : x)))
      await supabase.from('orders').update({ status: 'received', updated_at: new Date().toISOString() }).eq('id', o.id).eq('status', 'printing')
    }
  }

  /**
   * v25: only one screen may start printing an order. The database moves it Received -> Printing only if it is
   * still Received, so a second device (owner + staff, PC + phone) gets "already started" instead of a second copy.
   */
  async function claimForPrint(o: Order): Promise<boolean> {
    const { data, error } = await supabase.from('orders')
      .update({ status: 'printing', updated_at: new Date().toISOString() })
      .eq('id', o.id).eq('status', 'received').select('id')
    if (error) {
      setErr(te(error))
      return false
    }
    if (!data || data.length === 0) {
      setInfo(t('dpAlreadyStarted', { token: o.token }))
      void load()
      return false
    }
    setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, status: 'printing' } : x)))
    return true
  }

  /** v25: block the network this order came from (this shop only) and cancel its open orders. */
  async function blockSender(o: Order) {
    if (!await askConfirm(t('blockConfirm'), { icon: 'shield' })) return
    setErr(null)
    const { data, error } = await supabase.rpc('block_order_sender', { p_order_id: o.id })
    if (error) return setErr(te(error))
    const n = Number(data)
    setInfo(n < 0 ? t('blockNoId') : tn('blockDone_one', 'blockDone_other', n))
    void load()
  }

  /** v34: the shop marks an order Paid / Unpaid (UPI or cash). */
  async function setPaid(o: Order, paid: boolean) {
    setErr(null)
    const at = paid ? o.paid_at || new Date().toISOString() : null
    setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, paid_at: at } : x)))
    const { error } = await supabase.rpc('set_order_paid', { p_order_id: o.id, p_paid: paid })
    if (error) {
      setErr(te(error))
      void load()
    }
  }

  /** v34: "Report file" holds the order (files kept for review, hidden here) and tells the PrintQR team. */
  const [reporting, setReporting] = useState<Order | null>(null)
  async function sendReport(o: Order, reason: FileReportReason, note: string): Promise<string | null> {
    const { error } = await supabase.rpc('report_order_files', { p_order_id: o.id, p_reason: reason, p_note: note.trim() || null })
    if (error) return te(error)
    setReporting(null)
    setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, hold: true } : x)))
    setInfo(t('frSent', { token: o.token }))
    void load()
    return null
  }

  /** "Start printing": Pro / Plus in the Windows app also send the files to the printer; otherwise only the status moves. */
  async function startPrinting(o: Order) {
    const files = o.hold ? [] : (o.order_files || []).filter((f) => canDirectPrint(f.file_name))
    if (startPrints && !o.files_deleted && files.length) {
      if (printingId || !(await claimForPrint(o))) return
      return printDirect(o, files, true)
    }
    if (desk && !autoPrintAllowed && files.length) setInfo(t('apLocked'))
    // Website (no app), Pro / Plus: open the browser's print for each file right away. With Chrome started
    // with --kiosk-printing it goes straight to the default printer with no print window.
    if (!desk && !IN_APP && canPrint && autoPrintAllowed && !o.files_deleted && files.length) {
      if (printingId || !(await claimForPrint(o))) return
      if (await webPrint(files)) return setStatus(o, 'ready')
      // A file could not be read: put the order back so it can be started again.
      setOrders((l) => l.map((x) => (x.id === o.id ? { ...x, status: 'received' } : x)))
      await supabase.from('orders').update({ status: 'received', updated_at: new Date().toISOString() }).eq('id', o.id).eq('status', 'printing')
      return
    }
    return setStatus(o, 'printing')
  }

  /** Website: print order files through a hidden frame (PDF and images), one after another. */
  async function webPrint(files: OrderFile[]): Promise<boolean> {
    for (const f of files) {
      const { data, error } = await supabase.storage.from('uploads').download(f.storage_path)
      if (error || !data) { setErr(error ? te(error) : t('fileOpenFail')); return false }
      const pdf = /\.pdf$/i.test(f.file_name)
      const fileUrl = URL.createObjectURL(pdf ? new Blob([data], { type: 'application/pdf' }) : data)
      const n = Math.min(20, Math.max(1, f.copies || 1))
      let frameUrl = fileUrl
      if (!pdf) {
        const imgs = Array.from({ length: n }, () => `<div class="p"><img src="${fileUrl}"></div>`).join('')
        frameUrl = URL.createObjectURL(new Blob([`<!doctype html><html><head><style>@page{margin:8mm}html,body{margin:0}.p{height:100vh;display:flex;align-items:center;justify-content:center;page-break-after:always;break-after:page}.p:last-child{page-break-after:auto;break-after:auto}img{max-width:100%;max-height:100%;object-fit:contain}</style></head><body>${imgs}</body></html>`], { type: 'text/html' }))
      }
      // PDF: the browser prints one copy per print(), so print it `copies` times; images already repeat above.
      for (let c = 0; c < (pdf ? n : 1); c++) {
      const frame = document.createElement('iframe')
      frame.setAttribute('aria-hidden', 'true')
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none'
      document.body.appendChild(frame)
      await new Promise<void>((resolve) => {
        let fired = false
        const go = () => {
          if (fired) return
          fired = true
          window.setTimeout(() => {
            try { frame.contentWindow?.focus(); frame.contentWindow?.print() } catch { window.open(fileUrl, '_blank', 'noopener') }
            resolve()
          }, pdf ? 1200 : 400)
        }
        frame.onload = go
        window.setTimeout(go, 8000)
        frame.src = frameUrl
      })
      window.setTimeout(() => frame.remove(), 120000)
      }
      window.setTimeout(() => {
        URL.revokeObjectURL(fileUrl)
        if (frameUrl !== fileUrl) URL.revokeObjectURL(frameUrl)
      }, 125000)
    }
    return true
  }

  async function downloadFile(path: string, name: string) {
    const { data, error } = await supabase.storage.from('uploads').download(path)
    if (error || !data) return setErr(error ? te(error) : t('downloadFail'))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(data)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  async function deleteFiles(o: Order) {
    if (!await askConfirm(t('confirmDelete', { token: o.token }), { icon: 'trash' })) return
    // v24: photos may have a small '<path>.thumb.jpg' beside them (missing ones are ignored)
    const files = (o.order_files || []).map((f) => f.storage_path).filter(Boolean)
    const paths = files.flatMap((p) => [p, p + '.thumb.jpg'])
    if (paths.length) {
      const { error } = await supabase.storage.from('uploads').remove(paths)
      if (error) return setErr(te(error))
      // Mark the order "files deleted" only when nothing of it is left in storage (files and thumbnails):
      // remove() skips what it could not delete without an error, and a flag set too early hides the files from auto-delete.
      const folders = [...new Set(files.map((p) => p.split('/').slice(0, -1).join('/')))]
      for (const folder of folders) {
        const { data: left, error: listErr } = await supabase.storage.from('uploads').list(folder, { limit: 1000 })
        if (listErr) return setErr(te(listErr))
        if ((left || []).some((x) => paths.includes(`${folder}/${x.name}`))) return setErr(t('delFilesLeft'))
      }
    }
    const { error: upErr } = await supabase.from('orders').update({ files_deleted: true }).eq('id', o.id)
    if (upErr) return setErr(te(upErr))
    void load()
  }

  const keepHours = fileHours(shop)
  const shown = orders.filter((o) => matchesCounter(o, activeFilter))
  const active = shown.filter((o) => ['received', 'printing', 'ready'].includes(o.status))
  const finished = shown.filter((o) => ['done', 'cancelled'].includes(o.status))
  // Computer web / Windows app: the toggle sits in the middle of the bottom status bar.
  const doneRef = useRef<HTMLDivElement>(null)
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (IN_APP) return
    const mq = window.matchMedia('(min-width: 1024px)')
    const pick = () => setStatusSlot(mq.matches ? document.getElementById('status-mid') : null)
    pick()
    mq.addEventListener('change', pick)
    return () => mq.removeEventListener('change', pick)
  }, [])
  const allActive = orders.filter((o) => ['received', 'printing', 'ready'].includes(o.status)).length
  useEffect(() => { if (loaded) onCount?.(allActive) }, [loaded, allActive]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section>
      {err && <p className="notice error" role="alert"><Icon name="alert" size={18} /> <span>{err}</span></p>}
      {newNote && <p className="notice success new-order-note" role="status"><Icon name="bell" size={18} /> <span>{newNote}</span></p>}
      {info && <p className="notice success" role="status"><Icon name="printer" size={18} /> <span>{info}</span></p>}
      {desk && printersOpen && createPortal(
        // Bottom sheet on phones, centered card on computers; rendered on <body> so it sits above the bottom bar.
        <div className="dp-sheet-back no-print" onClick={onPrintersClose}>
          <div className="dp-sheet" role="dialog" aria-modal="true" aria-label={t('dpMenu')} onClick={(e) => e.stopPropagation()}>
            <span className="dp-grab" aria-hidden="true" />
            <div className="dp-head">
              <span className="dp-tile"><Icon name="orders" size={22} /></span>
              <div className="dp-head-tx">
                <b>{t('dpMenu')}</b>
                <small>{scanning ? t('dpFinding') : printers.length ? printers.find((p) => p.name === printer)?.displayName || t('dpDefaultPrinter') : t('dpNoneFound')}</small>
              </div>
              <button type="button" className="dp-x" onClick={onPrintersClose} aria-label={t('close')}><Icon name="x" size={20} /></button>
            </div>
            {printers.length > 0 && (
              <label className="dp-field">
                <span>{t('dpPrinter')}</span>
                <select value={printer} onChange={(e) => { setPrinterState(e.target.value); savePrinter(e.target.value) }}>
                  <option value="">{t('dpDefaultPrinter')}{(() => { const d = printers.find((p) => p.isDefault); return d ? ` (${d.displayName})` : '' })()}</option>
                  {printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
                </select>
              </label>
            )}
            <div className="dp-actions">
              <button type="button" className="btn primary" onClick={scan} disabled={scanning}><Icon name="rotate" size={18} className={scanning ? 'spin' : undefined} /> {t('dpRefresh')}</button>
              {desk.android && <button type="button" className={`btn${ipOpen ? ' on' : ''}`} onClick={() => setIpOpen((v) => !v)} aria-expanded={ipOpen}><Icon name="wifi" size={18} /> {t('dpAddIp')}</button>}
            </div>
            {desk.android && ipOpen && (
              <form className="dp-ip" onSubmit={addIp}>
                <input inputMode="decimal" placeholder="192.168.1.50" value={ip} onChange={(e) => setIp(e.target.value)} aria-label={t('dpAddIp')} autoFocus />
                <button type="submit" className="btn primary" disabled={ipBusy || !ip.trim()}>{ipBusy ? t('pleaseWait') : t('dpAdd')}</button>
              </form>
            )}
            {desk.android && (
              <p className="dp-note"><Icon name="info" size={16} /><span>{t('dpAndroidHint')}</span></p>
            )}
          </div>
        </div>,
        document.body
      )}
      {counters.length > 0 && (
        <div className="counter-filter">
          <label className="small muted" htmlFor="counter-filter">{t('cFilter')}</label>
          <select id="counter-filter" value={activeFilter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">{t('cAll')}</option>
            <option value="none">{t('cMain')}</option>
            {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      )}
      {!loaded && <OrdersSkel />}
      {loaded && (
        // Paper sheet with a folded top-left corner; the fold shows the active order count
        <div className={`card${active.length ? ' fold-card has-orders' : ' empty'}`} aria-label={`${t('dActive')}: ${active.length}`}>
          {active.length > 0 && <FoldCorner n={active.length} corner="tl" size={58} />}
          {active.length > 0 && (
            <div className="queue-summary" aria-hidden="true">
              {(['received', 'printing', 'ready'] as OrderStatus[]).map((st) => {
                const n = active.filter((o) => o.status === st).length
                return n ? <span key={st} className={`pill tiny s-${st}`}>{t(STATUS_TEXT[st])} · {n}</span> : null
              })}
            </div>
          )}
          {!active.length ? (
            <>
              <img className="no-orders-art" src={noOrdersArt} width={160} height={132} alt="" aria-hidden="true" />
              <strong>{t('noOrders')}</strong>
              <p className="muted small">{t('noOrdersSub')}</p>
            </>
          ) : (
            <div className="orders-grid">
              {active.map((o) => (
                <OrderCard key={o.id} o={o} keepHours={keepHours} lang={lang} onStatus={setStatus} onOpen={openFile} onDownload={downloadFile} onDelete={deleteFiles} onPrint={desk ? printDirect : undefined} onStart={startPrinting} onBlock={blockSender} onPaid={setPaid} onReport={setReporting} printingId={printingId} canEdit={!shop.staff} />
              ))}
            </div>
          )}
        </div>
      )}
      {finished.length > 0 && (
        <button type="button" className="btn ghost block show-done" onClick={() => setShowDone(!showDone)}>
          {showDone ? t('hideFinished') : t('showFinished', { n: finished.length })}
        </button>
      )}
      {finished.length > 0 && statusSlot && createPortal(
        <button type="button" className={'status-done' + (showDone ? ' on' : '')} aria-pressed={showDone}
          onClick={() => {
            const next = !showDone
            setShowDone(next)
            if (next) setTimeout(() => doneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
          }}>
          {showDone ? t('hideFinished') : t('showFinished', { n: finished.length })}
        </button>,
        statusSlot
      )}
      {showDone && (
        <div className="orders-grid" ref={doneRef}>
          {finished.map((o) => (
            <OrderCard key={o.id} o={o} keepHours={keepHours} lang={lang} onStatus={setStatus} onOpen={openFile} onDownload={downloadFile} onDelete={deleteFiles} onPrint={desk ? printDirect : undefined} onStart={startPrinting} onBlock={blockSender} onPaid={setPaid} onReport={setReporting} printingId={printingId} canEdit={!shop.staff} />
          ))}
        </div>
      )}
      {reporting && <ReportFileDialog o={reporting} onClose={() => setReporting(null)} onSend={sendReport} />}
    </section>
  )
}

/** v34 "Report file": reason + optional note. The order's files are then kept for the PrintQR team and hidden here. */
function ReportFileDialog({ o, onClose, onSend }: {
  o: Order
  onClose: () => void
  onSend: (o: Order, reason: FileReportReason, note: string) => Promise<string | null>
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState<FileReportReason | ''>('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!reason) return setErr(t('frPickReason'))
    setBusy(true)
    setErr(null)
    const m = await onSend(o, reason, note)
    setBusy(false)
    if (m) setErr(m)
  }
  return (
    <div className="cf-back" onClick={() => !busy && onClose()}>
      <form className="cf-box fr-box" role="dialog" aria-modal="true" aria-labelledby="fr-title" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <span className="cf-icon is-danger" aria-hidden="true"><Icon name="shield" size={22} /></span>
        <h2 id="fr-title" className="fr-title">{t('frTitle', { token: o.token })}</h2>
        <p className="small muted">{t('frSub')}</p>
        <fieldset className="fr-reasons">
          <legend className="small">{t('frReason')}</legend>
          {FILE_REPORT_REASONS.map((r) => (
            <label key={r} className={`fr-reason${reason === r ? ' on' : ''}`}>
              <input type="radio" name="fr-reason" value={r} checked={reason === r} disabled={busy} onChange={() => setReason(r)} />
              <span>{t(FILE_REPORT_REASON_KEY[r])}</span>
            </label>
          ))}
        </fieldset>
        <label className="field">
          <span>{t('frNote')}</span>
          <textarea rows={3} maxLength={500} value={note} disabled={busy} placeholder={t('frNoteHint')} onChange={(e) => setNote(e.target.value)} />
        </label>
        {reason === 'csam' && <p className="small fr-warn"><Icon name="alert" size={15} /> {t('frCsamWarn')}</p>}
        {err && <p className="notice error" role="alert"><Icon name="alert" size={18} /> <span>{err}</span></p>}
        <div className="cf-row">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn danger" disabled={busy}>{busy ? t('pleaseWait') : t('frSend')}</button>
        </div>
      </form>
    </div>
  )
}

// Realistic page curl on a corner (tl or tr), showing a count. The corner behind the curl is painted
// in the surrounding colour (--fold-bg) so the page looks peeled; the flap has a curved edge, a light
// gradient and a soft shadow underneath.
let foldSeq = 0
function FoldCorner({ n, corner, size }: { n: number; corner: 'tl' | 'tr'; size: number }) {
  const [id] = useState(() => 'fc' + ++foldSeq)
  const S = size
  const edge = `M${S} 0 Q${S * 0.56} ${S * 0.56} 0 ${S}`
  const flap = `${edge} C${S * 0.36} ${S * 1.02} ${S * 0.72} ${S * 0.98} ${S * 0.9} ${S * 0.9} C${S * 0.98} ${S * 0.72} ${S * 1.02} ${S * 0.36} ${S} 0Z`
  return (
    <span className={`fold fold-${corner}`} style={{ width: S, height: S }} aria-hidden="true">
      <svg width={S + 8} height={S + 8} viewBox={`0 0 ${S + 8} ${S + 8}`}>
        <defs>
          <linearGradient id={id + 'g'} x1="0.25" y1="0.25" x2="0.85" y2="0.85">
            <stop offset="0" stopColor="#7fb31a" />
            <stop offset="0.35" stopColor="#b5e84a" />
            <stop offset="0.8" stopColor="#e4f7b8" />
            <stop offset="1" stopColor="#f6fce6" />
          </linearGradient>
          <filter id={id + 's'} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="2" dy="3" stdDeviation="2.4" floodColor="#000" floodOpacity="0.28" />
          </filter>
        </defs>
        <g transform={corner === 'tr' ? `translate(${S} 0) scale(-1 1)` : undefined}>
          <path d={`M0 0H${S} Q${S * 0.56} ${S * 0.56} 0 ${S}Z`} className="fold-bg" />
          <path d={flap} fill={`url(#${id}g)`} filter={`url(#${id}s)`} />
        </g>
      </svg>
      <b>{n}</b>
    </span>
  )
}


function OrderCard(props: {
  o: Order
  onStatus: (o: Order, s: OrderStatus) => void
  onOpen: (path: string) => void
  onDownload: (path: string, name: string) => void
  onDelete: (o: Order) => void
  onPrint?: (o: Order, files: OrderFile[]) => void
  onStart?: (o: Order) => void
  printingId?: string | null
  /** Hours files stay (plan + owner setting): shows when they auto-delete. */
  keepHours?: number
  lang?: string
  onBlock?: (o: Order) => void
  /** v34: Paid / Unpaid toggle */
  onPaid?: (o: Order, paid: boolean) => void
  /** v34: "Report file" */
  onReport?: (o: Order) => void
  /** Viewer's Edit (opens the file in the Edit tab); owner only */
  canEdit?: boolean
}) {
  const { o, onStatus, onOpen, onDownload, onDelete, onPrint, onStart, onBlock, onPaid, onReport, printingId, keepHours, lang, canEdit = false } = props
  // v34: a reported order's files are kept for review and hidden from the shop.
  const held = !!o.hold
  const noFiles = o.files_deleted || held
  const paid = !!o.paid_at
  // v25: orders not printed yet keep their files for at least 48 hours.
  const keepFor = keepHours ? (['received', 'printing'].includes(o.status) ? Math.max(keepHours, 48) : keepHours) : 0
  const expiry = keepFor ? new Date(new Date(o.created_at).getTime() + keepFor * 3600 * 1000) : null
  // QA #41: always with the date, and an order not printed yet says both times (kept longer while waiting,
  // the plan's time once it is Ready) so the time does not seem to jump when the status changes.
  const fmtExp = (d: Date) => d.toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const expiryText = expiry ? fmtExp(expiry) : ''
  const waitingLonger = !!keepHours && keepFor > keepHours
  const afterReadyText = waitingLonger ? fmtExp(new Date(new Date(o.created_at).getTime() + (keepHours || 0) * 3600 * 1000)) : ''
  const printable = noFiles ? [] : (o.order_files || []).filter((f) => canDirectPrint(f.file_name))
  const busy = !!printingId
  const { t } = useI18n()
  const next = NEXT[o.status]
  // One viewer per order: Open shows all files (swipe); tapping a picture shows just that one.
  const [viewer, setViewer] = useState<{ start: number; only: boolean } | null>(null)
  const nextIcon = o.status === 'received' ? 'printer' : o.status === 'printing' ? 'check' : 'user'
  // New card (Nov 2026): inline Cancel confirm and a "more" menu for Block sender / Report file.
  const [confirming, setConfirming] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [menuOpen])
  const files = o.order_files || []
  const many = files.length > 1
  const open = ['received', 'printing', 'ready'].includes(o.status)
  const hasMenu = !!onBlock || (!!onReport && !noFiles)
  const moreMenu = hasMenu && (
    <div className="oc-more" ref={menuRef}>
      <button type="button" className="oc-btn oc-m" aria-label={t('ocMore')} title={t('ocMore')} aria-haspopup="menu" aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}><Icon name="more" size={18} /></button>
      {menuOpen && (
        <div className="oc-menu" role="menu">
          {onBlock && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onBlock(o) }}><Icon name="ban" size={16} /> {t('blockSender')}</button>}
          {onReport && !noFiles && <button type="button" role="menuitem" className="d" onClick={() => { setMenuOpen(false); onReport(o) }}><Icon name="flag" size={16} /> {t('frButton')}</button>}
        </div>
      )}
    </div>
  )
  return (
    <article className={`card order oc s-${o.status}`}>
      <div className="oc-top">
        <span className="token-chip" aria-label={`${t('sYourToken')} ${o.token}`}>#{o.token}</span>
        <div className="order-who">
          <strong>{o.customer_name || t('customer')}</strong>
          {/* QA #38: deleting the files also removes the customer's name and file names (privacy) - say so instead of a silent rename */}
          {o.files_deleted && !o.customer_name && <span className="small muted order-purged">{t('detailsRemoved')}</span>}
          <div className="order-meta">
            <span className="order-time"><Icon name="clock" size={14} /> {timeText(o.created_at, lang)}</span>
            {o.counter_name && <span className="pill tiny counter-pill"><Icon name="receipt" size={12} className="ico-inl" />{o.counter_name}</span>}
          </div>
        </div>
        <span className={`pill tiny s-${o.status}`}>{t(STATUS_TEXT[o.status])}</span>
      </div>
      <div className="oc-sum">
        <div>
          <div className="oc-l">{t('total')}</div>
          <strong className="amt">{rupees(Number(o.total))}</strong>
        </div>
        <div className="oc-sum-r">
          <PagesFlag files={o.order_files} />
          {onPaid && o.status !== 'cancelled' && (
            <button type="button" className={`paid-toggle${paid ? ' is-paid' : ''}`} aria-pressed={paid}
              title={paid ? t('paidTapUnpaid') : t('paidTapPaid')} onClick={() => onPaid(o, !paid)}>
              {paid ? <><Icon name="check" size={13} stroke={3} /> {t('paidYes')}</> : t('paidNo')}
            </button>
          )}
        </div>
      </div>
      {o.note && <p className="note"><Icon name="note" size={16} /> <span>{o.note}</span></p>}
      <ul className="files oc-files">
        {files.map((f, fi) => (
          <li key={f.id} className={!f.color && f.item_kind !== 'passport' ? 'pv-bw' : undefined}>
            <div className="oc-fr">
              {!noFiles && isImageName(f.file_name)
                ? <StoredImageThumb path={f.storage_path} name={f.file_name} onOpen={() => setViewer({ start: fi, only: true })} />
                : <span className="file-thumb oc-doc" aria-hidden="true"><Icon name={f.item_kind === 'passport' || f.item_kind === 'idcard' ? 'idcard' : 'file'} size={24} /></span>}
              <div className="oc-fi">
                <b className="oc-fname" title={f.file_name}>{f.file_name}</b>
                {f.item_kind === 'passport' ? (
                  <div className="file-meta">
                    <span className="pill tiny pp-pill"><Icon name="idcard" size={12} className="ico-inl" />{t('ppSheetLabel')}</span>
                    <span>{t('ppCalc', { n: f.photos ?? '?', s: f.pages_to_print })}{f.copies > 1 ? ` × ${f.copies}` : ''}</span>
                  </div>
                ) : f.item_kind === 'idcard' ? (
                  <div className="file-meta">
                    <span className="pill tiny pp-pill"><Icon name="idcard" size={12} className="ico-inl" />{t('idSheetLabel')}</span>
                    <span className={`mchip${f.color ? ' is-color' : ''}`}>{f.color ? t('color') : t('bw')}</span>
                    <span>{t('idCalc', { c: f.copies })} · {t('idPrintHint')}</span>
                  </div>
                ) : (
                  <div className="file-meta">
                    <span className={`mchip${f.color ? ' is-color' : ''}`}>{f.color ? t('color') : t('bw')}</span>
                    <span className="mchip">{f.duplex ? t('bothSides') : t('oneSide')}</span>
                    {f.binding && <span className="mchip is-extra">{t('optBinding')}</span>}
                    {f.lamination && <span className="mchip is-extra">{t('optLamination')}</span>}
                    <span>{t('calcLine', { p: f.pages_to_print, c: f.copies })}{f.page_range ? ` (${f.page_range})` : ''}</span>
                  </div>
                )}
              </div>
              {many && <b className="oc-fp">{rupees(Number(f.price))}</b>}
            </div>
            <PagesCheck f={f} />
            {/* A cancelled order is not printed: no Open / Print or Download (Delete files now stays below). */}
            {!noFiles && o.status !== 'cancelled' && (
              <div className="oc-fa">
                {onPrint && canDirectPrint(f.file_name) && (
                  <button type="button" disabled={busy} onClick={() => onPrint(o, [f])}>
                    <Icon name="printer" size={16} /> {printingId === f.id ? t('dpPrinting') : t('dpPrint')}
                  </button>
                )}
                <button type="button" onClick={() => onDownload(f.storage_path, f.file_name)}><Icon name="download" size={16} /> {t('download')}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!noFiles && o.status !== 'cancelled' && files.length > 0 && (
        <button type="button" className="oc-btn oc-open" onClick={() => setViewer({ start: 0, only: false })}>
          <Icon name="open" size={18} /> {many ? t('ocOpenN', { n: files.length }) : t('ocOpen')}
        </button>
      )}
      {viewer && (
        <OrderViewer
          files={(viewer.only ? [files[viewer.start]] : files).map((f) => ({ path: f.storage_path, name: f.file_name, bw: !f.color && f.item_kind !== 'passport' }))}
          start={viewer.only ? 0 : viewer.start} canEdit={canEdit} onClose={() => setViewer(null)} onOther={onOpen} />
      )}
      {held && !o.files_deleted && <p className="small files-gone fr-held"><Icon name="shield" size={15} /> {t('frHeld')}</p>}
      {o.files_deleted && <p className="small muted files-gone"><Icon name="trash" size={15} /> {t('filesDeleted')}</p>}
      {!noFiles && expiryText && (
        <div className="oc-keep"><Icon name="clock" size={14} />
          {waitingLonger
            ? <div><span>{t('ocKeptUntil', { time: expiryText })}</span><span>{t('ocDeletesReady', { time: afterReadyText })}</span></div>
            : <div><span>{t('filesExpireAt', { time: expiryText })}</span></div>}
        </div>
      )}
      {onPrint && !noFiles && printable.length > 1 && ['received', 'printing'].includes(o.status) && (
        <button type="button" className="oc-btn oc-all" disabled={busy} onClick={() => onPrint(o, printable)}>
          <Icon name="printer" size={18} /> {printingId === o.id ? t('dpPrinting') : t('dpPrintAll', { n: printable.length })}
        </button>
      )}
      {confirming ? (
        <div className="oc-cf" role="alert">
          <span>{t('confirmCancel')}</span>
          <button type="button" onClick={() => setConfirming(false)}>{t('ocKeep')}</button>
          <button type="button" className="y" onClick={() => { setConfirming(false); onStatus(o, 'cancelled') }}>{t('ocCancelOrder')}</button>
        </div>
      ) : open && next ? (
        <div className="oc-foot">
          <button type="button" className={`oc-btn oc-p next-${o.status}`} disabled={busy && o.status === 'received'}
            onClick={() => (o.status === 'received' && onStart ? onStart(o) : onStatus(o, next.to))}>
            <Icon name={nextIcon} size={18} /> {printingId === o.id && o.status === 'received' ? t('dpPrinting') : t(next.label)}
          </button>
          <button type="button" className="oc-btn oc-s" onClick={() => setConfirming(true)}>{t('cancel')}</button>
          {moreMenu}
        </div>
      ) : (
        <div className="oc-foot oc-end">
          <span className="oc-done">{o.status === 'cancelled' ? t('ocCancelled') : <><Icon name="check" size={15} /> {t('dst_done')}</>}</span>
          {!noFiles && <button type="button" className="oc-btn oc-del" onClick={() => onDelete(o)}><Icon name="trash" size={16} /> {t('deleteNow')}</button>}
          {moreMenu}
        </div>
      )}
    </article>
  )
}

/* ------------------------------------------------------------------ */

function RatesTab({ shop, v2, passportLocked, onUpgrade, onSaved }: {
  shop: Shop
  v2: boolean
  passportLocked: boolean
  onUpgrade: () => void
  onSaved: (s: Shop) => void
}) {
  const { t, te } = useI18n()
  const init: Rates = { ...shop.rates, passport_sheet: shop.rates.passport_sheet ?? DEFAULT_PASSPORT_RATE, idcard_sheet: shop.rates.idcard_sheet ?? DEFAULT_IDCARD_RATE, binding: shop.rates.binding ?? 0, lamination: shop.rates.lamination ?? 0 }
  // Raw text of each box, so a bad entry ("-5", "abc", empty) is shown with a message instead of silently dropped.
  const [r, setR] = useState<Partial<Record<keyof Rates, string>>>(() => {
    const o: Partial<Record<keyof Rates, string>> = {}
    for (const k of Object.keys(init) as (keyof Rates)[]) o[k] = String(init[k] ?? 0)
    return o
  })
  const [touched, setTouched] = useState<Partial<Record<keyof Rates, boolean>>>({})
  const [tried, setTried] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const fields: { k: keyof Rates; label: Key; hint: Key }[] = [
    { k: 'bw_single', label: 'rate_bw_single', hint: 'perPage' },
    { k: 'bw_double', label: 'rate_bw_double', hint: 'perPage' },
    { k: 'color_single', label: 'rate_color_single', hint: 'perPage' },
    { k: 'color_double', label: 'rate_color_double', hint: 'perPage' }
  ]
  // The passport rate is only used by the server after the v2 database update.
  // Free plan: passport sheet is a Pro feature (shown locked below, not editable).
  if (v2 && !passportLocked) fields.push({ k: 'passport_sheet', label: 'rate_passport_sheet', hint: 'perSheet' })
  // ID card sheet (v23): Pro / Plus like the passport sheet. Saved in rates; used once the v23 SQL has run.
  if (v2 && !passportLocked) fields.push({ k: 'idcard_sheet', label: 'rate_idcard_sheet', hint: 'perIdSheet' })
  const extras: [keyof Rates, Key, Key][] = [['binding', 'rate_binding', 'perCopy'], ['lamination', 'rate_lamination', 'perLamSheet']]
  const editable: (keyof Rates)[] = [...fields.map((f) => f.k), ...extras.map(([k]) => k)]
  /** Error key for one box, or null when it holds a valid rate (0 or more, up to 2 decimals). */
  const rateError = (k: keyof Rates): Key | null => {
    const v = String(r[k] ?? '').trim().replace(',', '.')
    if (v === '') return 'rateErrEmpty'
    if (/^-/.test(v) && !isNaN(Number(v))) return 'rateErrNegative'
    if (!/^\d+(\.\d{1,2})?$/.test(v) && !/^\.\d{1,2}$/.test(v)) return 'rateErrInvalid'
    return null
  }
  const num = (k: keyof Rates) => Number(String(r[k] ?? '').trim().replace(',', '.'))
  const isZeroPrint = (k: keyof Rates) => fields.some((f) => f.k === k) && !rateError(k) && num(k) === 0
  async function save(e: FormEvent) {
    e.preventDefault()
    setTried(true)
    if (editable.some((k) => rateError(k))) return setMsg({ text: t('rateErrFix'), error: true })
    // Paid print rates at ₹0 make those prints free for customers: allowed, but only after a clear yes.
    const zero = fields.filter((f) => isZeroPrint(f.k))
    if (zero.length && !await askConfirm(t('rateZeroAsk'), { icon: 'alert', ok: t('rateZeroOk'), body: t('rateZeroBody', { list: zero.map((f) => t(f.label)).join(', ') }) })) return
    const clean: Rates = {
      ...shop.rates,
      bw_single: num('bw_single'),
      bw_double: num('bw_double'),
      color_single: num('color_single'),
      color_double: num('color_double'),
      binding: num('binding'),
      lamination: num('lamination')
    }
    if (v2 && !passportLocked) clean.passport_sheet = num('passport_sheet')
    if (v2 && !passportLocked) clean.idcard_sheet = num('idcard_sheet')
    const { data, error } = await supabase.from('shops').update({ rates: clean }).eq('id', shop.id).select().single()
    if (error) return setMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setMsg({ text: t('ratesSaved'), error: false })
  }
  const rateInput = (k: keyof Rates, label: Key, hint: Key) => {
    const err = (tried || touched[k]) ? rateError(k) : null
    const zero = !err && isZeroPrint(k)
    const hid = `rate-${k}-hint`, eid = `rate-${k}-err`
    return (
      // QA #44: a <div> with a label for the input only, so the field's name is not glued to the ₹ sign and the hint
      <div className="field" key={k}>
        <label htmlFor={`rate-${k}`}>{t(label)}</label>
        <div className="input-affix">
          <span className="affix" aria-hidden="true">₹</span>
          <input id={`rate-${k}`} type="text" inputMode="decimal" autoComplete="off" value={r[k] ?? ''}
            aria-invalid={err ? true : undefined} aria-describedby={err || zero ? `${eid} ${hid}` : hid}
            onChange={(e) => { setR({ ...r, [k]: e.target.value }); setMsg(null) }}
            onBlur={() => setTouched({ ...touched, [k]: true })} />
        </div>
        {err && <small className="hint" id={eid} role="alert" style={{ color: 'var(--c-red-ink)', fontWeight: 600 }}>{t(err)}</small>}
        {zero && <small className="hint" id={eid} style={{ color: 'var(--c-amber-ink)', fontWeight: 600 }}>{t('rateZeroWarn')}</small>}
        <small className="hint" id={hid}>{t(hint)}</small>
      </div>
    )
  }
  return (
    <form className="card form-card" onSubmit={save}>
      <h2 className="card-title">{t('ratesTitle')}</h2>
      <p className="small muted">{t('ratesSub')}</p>
      <div className="rates-grid">
        {fields.map((f) => rateInput(f.k, f.label, f.hint))}
        {v2 && passportLocked && ([['rate_passport_sheet', 'ppProOnly'], ['rate_idcard_sheet', 'idProOnly']] as [Key, Key][]).map(([label, hint]) => (
          <div className="field locked-field" key={label}>
            <span>{`${t(label)} `}<span className="pro-badge">{t('planPro')}</span></span>
            <div className="input-affix">
              <span className="affix"><Icon name="lock" size={16} /></span>
              <input value="" disabled placeholder={t('proFeature')} aria-label={t(label)} />
            </div>
            <small className="hint">
              {t(hint)}{' '}
              <button type="button" className="link small" onClick={onUpgrade}>{t('seePlans')}</button>
            </small>
          </div>
        ))}
      </div>
      <h3 className="sub-title">{t('ratesExtrasTitle')}</h3>
      <p className="small muted">{t('ratesExtrasSub')}</p>
      <div className="rates-grid">
        {extras.map(([k, label, hint]) => rateInput(k, label, hint))}
      </div>
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      <button className="btn primary block lg">{t('save')}</button>
    </form>
  )
}

/* ------------------------------------------------------------------ */

const POSTER_THEMES: { v: PosterTheme; k: Key }[] = [
  { v: 'lime', k: 'qpLime' }, { v: 'paper', k: 'qpPaper' }, { v: 'sunrise', k: 'qpSunrise' }, { v: 'ocean', k: 'qpOcean' }
]
const POSTER_QS: { v: PosterQrStyle; k: Key }[] = [{ v: 'dots', k: 'qpDots' }, { v: 'round', k: 'qpRounded' }, { v: 'classic', k: 'qpClassic' }]

/** What gets saved in shops.qr_design (old card fields dropped, only hidden sections kept). */
function cleanDesign(d: QrDesign): QrDesign {
  const hide = Object.fromEntries(Object.entries(d.hide || {}).filter(([, v]) => v)) as QrDesign['hide']
  return {
    theme: d.theme || 'lime',
    qs: d.qs || 'dots',
    ...(d.logo ? { logo: d.logo } : {}),
    ...(d.tagline?.trim() ? { tagline: d.tagline.trim().slice(0, 48) } : {}),
    ...(d.headline?.trim() ? { headline: d.headline.trim().slice(0, 60) } : {}),
    ...(d.footer?.trim() ? { footer: d.footer.trim().slice(0, 60) } : {}),
    ...(hide && Object.keys(hide).length ? { hide } : {})
  }
}

function QrTab({ shop, counters, counterId, onCounter, pro, free, plus, onUpgrade, onSaved }: {
  shop: Shop
  counters: Counter[]
  counterId: string
  onCounter: (id: string) => void
  pro: boolean
  free: boolean
  /** Plus: no "PrintQR by Receipto" on the poster, the shop photo can sit in the middle of the QR. */
  plus: boolean
  onUpgrade: () => void
  onSaved: (s: Shop) => void
}) {
  const { t, te } = useI18n()
  // Poster design (Pro / Plus). Free shops get the standard Lime poster.
  const canDesign = !free
  const saved = (shop.qr_design || {}) as QrDesign
  const [design, setDesign] = useState<QrDesign>(saved)
  const [designMsg, setDesignMsg] = useState<{ text: string; error: boolean } | null>(null)
  const dirty = canDesign && JSON.stringify(cleanDesign(design)) !== JSON.stringify(cleanDesign(saved))
  const photoOk = plus && !!shop.logo_url
  const use = canDesign ? design : {}
  const hide = use.hide || {}
  const o: PosterOpts = {
    theme: use.theme || 'lime',
    qs: use.qs || 'dots',
    logo: use.logo || (photoOk ? 'shop' : 'receipto'),
    tagline: use.tagline?.trim() || '',
    headline: use.headline?.trim() || '',
    footer: use.footer?.trim() || '',
    // Free shops get the simple poster: name, address, QR, headline and the Powered by line only.
    rates: canDesign && !hide.rates,
    steps: canDesign && !hide.steps,
    link: canDesign && !hide.link,
    phone: canDesign && !hide.phone
  }
  const setHide = (k: keyof NonNullable<QrDesign['hide']>, shown: boolean) => setDesign({ ...design, hide: { ...(design.hide || {}), [k]: !shown } })
  async function saveDesign() {
    const clean = cleanDesign(design)
    const { data, error } = await supabase.from('shops').update({ qr_design: clean }).eq('id', shop.id).select().single()
    if (error) return setDesignMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setDesign(clean)
    setDesignMsg({ text: t('saved'), error: false })
  }
  const counter = counters.find((c) => c.id === counterId) || null
  const counterName = counter?.name || ''
  // Pro: the poster carries a short code (dynamic). Before the v5 update, or on Free, it is the plain shop link.
  const [dyn, setDyn] = useState<QrLink | null>(null)
  const [dynReady, setDynReady] = useState(false)
  const [dynMsg, setDynMsg] = useState<{ text: string; error: boolean } | null>(null)
  const slot = counter?.id || 'main'
  useEffect(() => {
    setDyn(null)
    setDynMsg(null)
    setDynReady(false)
    let alive = true
    // Look up an existing code first (works even if Pro lapsed), then create one when Pro.
    supabase.from('qr_links').select('*').eq('shop_id', shop.id).eq('slot', slot).maybeSingle()
      .then(async ({ data, error }) => {
        if (!alive) return
        if (error) return setDynReady(true)
        if (data) {
          setDyn(data as QrLink)
          return setDynReady(true)
        }
        if (!pro) return setDynReady(true)
        const r = await supabase.rpc('ensure_qr_link', { p_shop: shop.id, p_counter: counter?.id ?? null })
        if (!alive) return
        if (!r.error && r.data) setDyn(r.data as QrLink)
        setDynReady(true)
      })
    return () => { alive = false }
  }, [shop.id, slot, pro, counter?.id])
  const url = dyn ? qrCodeUrl(dyn.code) : shopUrl(shop.slug, counter?.id)
  async function updateDyn(patch: Partial<Pick<QrLink, 'target_counter_id' | 'paused'>>) {
    if (!dyn) return
    const { data, error } = await supabase.from('qr_links').update(patch).eq('code', dyn.code).select().single()
    if (error) return setDynMsg({ text: te(error), error: true })
    setDyn(data as QrLink)
    setDynMsg({ text: t('dynSaved'), error: false })
  }

  // Live A4 preview, scaled to the space it has (desktop: also to the window height).
  const stageRef = useRef<HTMLDivElement>(null)
  const posterRef = useRef<HTMLDivElement>(null)
  const [k, setK] = useState(0.4)
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const fit = () => {
      const desk = window.innerWidth >= 1024
      const w = el.clientWidth - (desk ? 48 : 24)
      const h = desk ? window.innerHeight - 150 : Infinity
      setK(Math.max(0.2, Math.min(1, w / POSTER_W, h / POSTER_H)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    window.addEventListener('resize', fit)
    return () => { ro.disconnect(); window.removeEventListener('resize', fit) }
  }, [])

  const [busy, setBusy] = useState<'' | 'png' | 'pdf'>('')
  const [outMsg, setOutMsg] = useState<{ text: string; error: boolean } | null>(null)
  const fileBase = `${shop.slug}${counterName ? '-' + (counterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'counter') : ''}-qr-poster`
  async function render(kind: 'png' | 'pdf') {
    const el = posterRef.current
    if (!el || busy || !dynReady) return
    setBusy(kind)
    setOutMsg({ text: t('qpPreparing'), error: false })
    try {
      const c = await posterCanvas(el, kind === 'png' ? 2 : 3)
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, kind === 'png' ? 'image/png' : 'image/jpeg', 0.95))
      c.width = c.height = 1
      if (!blob) throw new Error('no blob')
      if (kind === 'png') {
        await savePosterPng(blob, fileBase + '.png')
        setOutMsg({ text: t('qpPngDone'), error: false })
      } else {
        setOutMsg(null)
        await printPosterImage(blob, shop.name)
      }
    } catch (e) {
      console.error('[PrintQR poster]', e)
      setOutMsg({ text: t('qpPngFail'), error: true })
    } finally {
      setBusy('')
    }
  }
  const [copied, setCopied] = useState(false)
  function copy() {
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  const d = design
  return (
    <section className="qp">
      <div className="qp-stage" ref={stageRef}>
        <div className="qp-fit" style={{ width: POSTER_W * k, height: POSTER_H * k }}>
          <div className="qp-scale" style={{ transform: `scale(${k})` }}>
            <QrPoster ref={posterRef} shop={shop} url={url} counterName={counterName} o={o} plus={plus} loading={!dynReady} />
          </div>
        </div>
      </div>
      <aside className="card qp-ctl">
        <p className="small muted qp-lead">{t('qrHint')}</p>
        {counters.length > 0 && (
          <label className="field">
            <span>{t('cQrFor')}</span>
            <select value={counter?.id || ''} onChange={(e) => onCounter(e.target.value)}>
              <option value="">{t('cMain')}</option>
              {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {dyn && (
          <div className="dyn-qr">
            <div className="dyn-head">
              <strong>{t('dynQr')} <span className="pro-badge">{t('planPro')}</span></strong>
              <span className="small muted">{t('dynScans')}: <b>{dyn.scans}</b>{dyn.paused ? ` · ${t('dynPaused')}` : ''}</span>
            </div>
            <p className="small muted">{t('dynQrSub')}</p>
            <div className="dyn-row">
              <label className="field">
                <span>{t('dynOpens')}</span>
                <select value={dyn.target_counter_id || ''} disabled={!pro}
                  onChange={(e) => void updateDyn({ target_counter_id: e.target.value || null })}>
                  <option value="">{t('cMain')}</option>
                  {counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button type="button" className={`btn small${dyn.paused ? ' primary' : ''}`} disabled={!pro}
                onClick={() => void updateDyn({ paused: !dyn.paused })}>
                {dyn.paused ? t('dynResume') : t('dynPause')}
              </button>
            </div>
            <p className="small muted">{t('dynOld')}</p>
            {dynMsg && <p className={`notice${dynMsg.error ? ' error' : ' success'}`}>{dynMsg.text}</p>}
          </div>
        )}
        {free && !dyn && (
          <p className="small muted">
            <span className="pro-badge">{t('planPro')}</span> {t('dynFreeHint')}{' '}
            <button type="button" className="link small" onClick={onUpgrade}>{t('seePlans')}</button>
          </p>
        )}

        <div className={`qp-design${canDesign ? '' : ' is-locked'}`}>
          <div className="qp-dhead">
            <h3>{canDesign ? null : <Icon name="lock" size={14} className="ico-inl" />}{t('qpTitle')}</h3>
            <span className="pro-badge">{t('planPro')}</span>
          </div>
          <p className="small muted">{canDesign ? t('qpDesignSub') : t('qdLocked')}</p>
          <fieldset disabled={!canDesign} className="qd-fields">
            <div className="qp-sec">
              <h4>{t('qpTheme')}</h4>
              <div className="qp-sw" role="group" aria-label={t('qpTheme')}>
                {POSTER_THEMES.map((x) => (
                  <button key={x.v} type="button" className={o.theme === x.v ? 'on' : ''} aria-pressed={o.theme === x.v}
                    onClick={() => setDesign({ ...d, theme: x.v })}>
                    <i style={{ background: `linear-gradient(135deg, ${THEME_ACC[x.v]} 50%, ${THEME_DEEP[x.v]} 50%)` }} />{t(x.k)}
                  </button>
                ))}
              </div>
            </div>
            <div className="qp-sec">
              <h4>{t('qpQrStyle')}</h4>
              <div className="seg" role="group" aria-label={t('qpQrStyle')}>
                {POSTER_QS.map((x) => (
                  <button key={x.v} type="button" className={o.qs === x.v ? 'on' : ''} aria-pressed={o.qs === x.v}
                    onClick={() => setDesign({ ...d, qs: x.v })}>{t(x.k)}</button>
                ))}
              </div>
            </div>
            <div className="qp-sec">
              <h4>{t('qpLogo')}</h4>
              <div className="seg" role="group" aria-label={t('qpLogo')}>
                {!plus && <button type="button" className={o.logo === 'receipto' ? 'on' : ''} aria-pressed={o.logo === 'receipto'}
                  onClick={() => setDesign({ ...d, logo: 'receipto' })}>Receipto</button>}
                <button type="button" className={o.logo === 'initials' ? 'on' : ''} aria-pressed={o.logo === 'initials'}
                  onClick={() => setDesign({ ...d, logo: 'initials' })}>{t('qpInitials')}</button>
                <button type="button" className={o.logo === 'shop' ? 'on' : ''} aria-pressed={o.logo === 'shop'} disabled={!photoOk}
                  title={photoOk ? undefined : t('qpPhotoPlus')} onClick={() => setDesign({ ...d, logo: 'shop' })}>
                  {photoOk ? null : <Icon name="lock" size={13} />}{t('qpShopPhoto')}
                </button>
              </div>
            </div>
            <div className="qp-sec">
              <h4>{t('qpShow')}</h4>
              <label className="qp-tg">{t('qpRates')}<input type="checkbox" checked={o.rates} onChange={(e) => setHide('rates', e.target.checked)} /><i /></label>
              <label className="qp-tg">{t('qpSteps')}<input type="checkbox" checked={o.steps} onChange={(e) => setHide('steps', e.target.checked)} /><i /></label>
              <label className="qp-tg">{t('qpLink')}<input type="checkbox" checked={o.link} onChange={(e) => setHide('link', e.target.checked)} /><i /></label>
              {shop.phone && <label className="qp-tg">{t('qpPhone')}<input type="checkbox" checked={o.phone} onChange={(e) => setHide('phone', e.target.checked)} /><i /></label>}
            </div>
            <div className="qp-sec">
              <h4>{t('qpText')}</h4>
              <label className="field"><span>{t('qpTagline')}</span>
                <input value={d.tagline || ''} maxLength={48} placeholder={t('qpTaglinePh')} onChange={(e) => setDesign({ ...d, tagline: e.target.value })} /></label>
              <label className="field"><span>{t('qdHeadline')}</span>
                <input value={d.headline || ''} maxLength={60} placeholder={t('posterHeadline')} onChange={(e) => setDesign({ ...d, headline: e.target.value })} /></label>
              <label className="field"><span>{t('qdFooter')}</span>
                <input value={d.footer || ''} maxLength={60} placeholder={t('qdFooterPh')} onChange={(e) => setDesign({ ...d, footer: e.target.value })} /></label>
            </div>
          </fieldset>
          {canDesign ? (
            <div className="qp-save">
              <button type="button" className="btn primary" disabled={!dirty} onClick={() => void saveDesign()}>{t('save')}</button>
              {dirty && <span className="small muted">{t('qpUnsaved')}</span>}
            </div>
          ) : (
            <div className="upgrade-prompt">
              <span><Icon name="lock" size={14} className="ico-inl" />{t('qdLocked')} <span className="pro-badge">{t('planPro')}</span></span>
              <button type="button" className="btn primary small" onClick={onUpgrade}>{t('seePlans')}</button>
            </div>
          )}
          {designMsg && !dirty && <p className={`notice${designMsg.error ? ' error' : ' success'}`}>{designMsg.text}</p>}
        </div>

        <div className="qp-acts">
          <button type="button" className="btn primary lg" disabled={!!busy || !dynReady} onClick={() => void render('png')}>
            <Icon name="download" size={18} /> {t('qpPng')}
          </button>
          <button type="button" className="btn lg" disabled={!!busy || !dynReady} onClick={() => void render('pdf')}>
            <Icon name="printer" size={18} /> {t('qpPdf')}
          </button>
          <button type="button" className="btn" onClick={copy}><Icon name={copied ? 'check' : 'copy'} size={18} /> {copied ? t('linkCopied') : t('copyLink')}</button>
        </div>
        {outMsg && <p className={`notice${outMsg.error ? ' error' : ''}`} role="status">{outMsg.text}</p>}
        <p className="small muted qp-note">{t('qpDetailsNote')}</p>
      </aside>
    </section>
  )
}

/* ------------------------------------------------------------------ */

type HistRow = { id: string; token: number; customer_name: string | null; status: OrderStatus; total: number; created_at: string; counter_name?: string | null; order_files?: { file_name: string }[] | null }
const HIST_RANGES: { days: number; label: Key }[] = [
  { days: 7, label: 'h7d' },
  { days: 30, label: 'h30d' },
  { days: 183, label: 'h6m' },
  { days: 365, label: 'h1y' }
]
const HIST_PAGE = 50

/** Amount that counts up to its value (500 ms ease-out); jumps straight there with reduced motion. */
function CountUp({ v }: { v: number }) {
  const [shown, setShown] = useState(v)
  const cur = useRef(v)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { cur.current = v; setShown(v); return }
    const from = cur.current
    let raf = 0
    const t0 = performance.now()
    const step = (ts: number) => {
      const k = Math.min(1, (ts - t0) / 500), e = 1 - Math.pow(1 - k, 3)
      cur.current = from + (v - from) * e
      setShown(cur.current)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [v])
  return <>{rupees(Math.round(shown))}</>
}

/** Android phone earnings: the Today ticket and two small cards while the summary loads. */
function ErnSkel() {
  return (
    <div aria-busy="true">
      <div className="ern-today ern-skel"><div className="skel skel-line w40" /><div className="skel skel-num" /><div className="ern-stub"><span className="skel skel-line w40" /></div></div>
      <div className="ern-two">
        <div className="ern-card"><div className="skel skel-line w60" /><div className="skel skel-num" /><div className="skel skel-line w40" /></div>
        <div className="ern-card"><div className="skel skel-line w60" /><div className="skel skel-num" /><div className="skel skel-line w40" /></div>
      </div>
    </div>
  )
}

function Report({ shop, onUpgrade, v2, onQr }: { shop: Shop; onUpgrade: () => void; v2?: boolean; onQr?: () => void }) {
  const { t, tn, te, lang } = useI18n()
  const tier = shopTier(shop)
  const maxDays = HISTORY_DAYS[tier]
  const [rows, setRows] = useState<{ status: OrderStatus; total: number; created_at: string; paid_at?: string | null }[] | null>(null)
  useEffect(() => {
    const since = new Date(Date.now() - 30 * 86400 * 1000).toISOString()
    const get = (cols: string) => supabase
      .from('orders')
      .select(cols)
      .eq('shop_id', shop.id)
      .in('status', ['received', 'printing', 'ready', 'done'])
      .gte('created_at', since)
    void (async () => {
      // paid_at comes with the v34 database update; before it, load the summary without it.
      let { data, error } = await get('status,total,created_at,paid_at')
      if (error) ({ data } = await get('status,total,created_at'))
      setRows((data || []) as unknown as NonNullable<typeof rows>)
    })()
  }, [shop.id])

  // Order history: as far back as the plan allows (7 days / 6 months / 1 year; the database hides older rows).
  const [range, setRange] = useState(7)
  const [locked, setLocked] = useState<number | null>(null)
  const [hist, setHist] = useState<HistRow[] | null>(null)
  const [more, setMore] = useState(false)
  const [histErr, setHistErr] = useState<string | null>(null)
  const loadHist = useCallback(async (from: number, days: number) => {
    const since = new Date(Date.now() - days * 86400 * 1000).toISOString()
    const q = (cols: string) => supabase
      .from('orders')
      .select(cols)
      .eq('shop_id', shop.id)
      .neq('status', 'uploading')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .range(from, from + HIST_PAGE - 1)
    // Android phone design shows the first file's name; fall back to the plain columns if the join fails.
    let { data, error } = await q('id,token,customer_name,status,total,created_at,counter_name' + (v2 ? ',order_files(file_name)' : ''))
    if (error && v2) ({ data, error } = await q('id,token,customer_name,status,total,created_at,counter_name'))
    if (error) return setHistErr(te(error))
    const list = (data || []) as unknown as HistRow[]
    setHist((h) => (from ? [...(h || []), ...list] : list))
    setMore(list.length === HIST_PAGE)
    // te only translates errors
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shop.id, v2])
  useEffect(() => { setHist(null); void loadHist(0, Math.min(range, maxDays)) }, [range, maxDays, loadHist])

  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const sum = (from: number) => {
    const list = (rows || []).filter((r) => new Date(r.created_at).getTime() >= from)
    return {
      count: list.length,
      total: list.reduce((s, r) => s + Number(r.total), 0),
      paid: list.reduce((s, r) => s + (r.paid_at ? Number(r.total) : 0), 0)
    }
  }
  const today = sum(startOfDay.getTime())
  const week = sum(startOfDay.getTime() - 6 * 86400 * 1000)
  const month = sum(startOfDay.getTime() - 29 * 86400 * 1000)

  const cards: { label: Key; v: { count: number; total: number; paid: number }; accent?: boolean; lock?: boolean }[] = [
    { label: 'today', v: today, accent: true },
    { label: 'last7', v: week },
    { label: 'last30', v: month, lock: maxDays < 30 }
  ]
  const loc = lang === 'hi' ? 'hi-IN' : 'en-IN'
  const groups: { day: string; list: HistRow[] }[] = []
  for (const r of hist || []) {
    const day = new Date(r.created_at).toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    const g = groups[groups.length - 1]
    if (g && g.day === day) g.list.push(r)
    else groups.push({ day, list: [r] })
  }
  const lockedTier = locked ? tierFor(HISTORY_DAYS, locked) : null

  if (v2) {
    // Android phone (user 2026-11-29, print-earnings.html): lime Today ticket, two small cards, history list.
    const yStart = startOfDay.getTime() - 86400 * 1000
    const yest = (rows || []).filter((r) => { const x = new Date(r.created_at).getTime(); return x >= yStart && x < startOfDay.getTime() }).reduce((a, r) => a + Number(r.total), 0)
    const pct = yest > 0 ? Math.round(((today.total - yest) / yest) * 100) : null
    const cmp = pct !== null && today.count > 0 ? t('ernVsYest', { p: (pct > 0 ? '+' : '') + pct + '%' })
      : today.count > 0 ? t('paidToday', { paid: rupees(today.paid), left: rupees(Math.max(0, today.total - today.paid)) }) : ''
    const dayLabel = (iso: string) => {
      const d = new Date(iso); d.setHours(0, 0, 0, 0)
      const diff = Math.round((startOfDay.getTime() - d.getTime()) / 86400000)
      return diff === 0 ? t('today') : diff === 1 ? t('ernYesterday') : new Date(iso).toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' })
    }
    const g2: { day: string; list: HistRow[] }[] = []
    for (const r of hist || []) {
      const day = dayLabel(r.created_at)
      const g = g2[g2.length - 1]
      if (g && g.day === day) g.list.push(r)
      else g2.push({ day, list: [r] })
    }
    const ext = (r: HistRow) => {
      const f = r.order_files?.[0]?.file_name
      const e = f && /\.([a-z0-9]{1,4})$/i.exec(f)?.[1]
      return e ? (e.toLowerCase() === 'docx' ? 'DOC' : e.toLowerCase() === 'jpeg' ? 'JPG' : e.toUpperCase()) : '#' + r.token
    }
    const sub = (r: HistRow) => {
      const fs = r.order_files || []
      const name = fs[0]?.file_name
      const base = name ? name + (fs.length > 1 ? ` +${fs.length - 1}` : '') : `#${r.token} · ${t(STATUS_TEXT[r.status])}`
      return r.counter_name ? `${base} · ${r.counter_name}` : base
    }
    const rangeLabel = t(HIST_RANGES.find((r) => r.days === Math.min(range, maxDays))?.label || 'h7d')
    return (
      <section className="ern">
        {!rows ? <ErnSkel /> : (
          <>
            <div className="ern-today ern-in" style={{ '--n': 0 } as CSSProperties}>
              <div className="ern-lbl">{t('today')}</div>
              <div className="ern-big"><CountUp v={today.total} /></div>
              <div className="ern-stub"><span>{tn('orders_one', 'orders_other', today.count)}</span>{cmp && <em>{cmp}</em>}</div>
            </div>
            <div className="ern-two">
              <div className="ern-card ern-in" style={{ '--n': 1 } as CSSProperties}>
                <div className="ern-lbl">{t('last7')}</div>
                <div className="ern-fig"><CountUp v={week.total} /></div>
                <div className="ern-sub">{tn('orders_one', 'orders_other', week.count)}</div>
              </div>
              {maxDays < 30 ? (
                <button type="button" className="ern-card ern-lock ern-in" style={{ '--n': 2 } as CSSProperties} onClick={onUpgrade}>
                  <span className="ern-row1"><span className="ern-lbl">{t('last30')}</span><Icon name="lock" size={16} /></span>
                  <span className="ern-fig" aria-hidden="true">₹••••</span>
                  <span className="ern-plans"><span className="ern-pro">{t('planPro')}</span>{t('seePlans')}</span>
                </button>
              ) : (
                <div className="ern-card ern-in" style={{ '--n': 2 } as CSSProperties}>
                  <div className="ern-lbl">{t('last30')}</div>
                  <div className="ern-fig"><CountUp v={month.total} /></div>
                  <div className="ern-sub">{tn('orders_one', 'orders_other', month.count)}</div>
                </div>
              )}
            </div>
            <div className="ern-note ern-in" style={{ '--n': 3 } as CSSProperties}><Icon name="info" size={16} />{t('reportNote')}</div>
          </>
        )}

        <div className="ern-card ern-hist ern-in" style={{ '--n': 4 } as CSSProperties}>
          <h2>{t('histTitle')}</h2>
          <p>{t('histSub', { n: t(HIST_RANGES.find((r) => r.days === maxDays)?.label || 'h7d') })}</p>
          <div className="ern-chips" role="group" aria-label={t('histTitle')}>
            {HIST_RANGES.map((r) => {
              const lk = r.days > maxDays
              const on = !lk && range === r.days
              return (
                <button key={r.days} type="button" className={`ern-chip${on ? ' on' : ''}`} aria-pressed={on}
                  onClick={() => (lk ? setLocked(r.days) : (setLocked(null), setRange(r.days)))}>
                  {lk && <Icon name="lock" size={14} />}{t(r.label)}
                </button>
              )
            })}
          </div>
          {locked && lockedTier && (
            <div className="ern-up" role="status">
              <div className="ern-up-top">
                <span className="ern-up-ic" aria-hidden="true"><Icon name="lock" size={22} /></span>
                <div className="ern-up-tx">
                  <b>{t('histLocked', { n: t(HIST_RANGES.find((r) => r.days === locked)!.label) })}</b>
                  <span className="ern-up-pill">{lockedTier === 'plus' ? t('planPlus') : t('planPro')}</span>
                </div>
              </div>
              <button type="button" className="ern-up-btn" onClick={onUpgrade}>{t('seePlans')}<Icon name="arrow" size={20} /></button>
            </div>
          )}
          {histErr && <p className="notice error">{histErr}</p>}
          {!hist && !histErr && <QrLoadBlock small />}
          {/* While a locked range's upgrade card shows, the empty state stays hidden (user 2026-11-29) */}
          {hist && !hist.length && !locked && (
            <div className="ern-empty">
              <svg className="ern-rc" viewBox="0 0 64 76" fill="none" aria-hidden="true"><path d="M6 2h52v66l-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5-6.5 5-6.5-5L6 68z" fill="var(--ern-paper)" stroke="var(--ern-hair2)" strokeWidth="1.5" /><path d="M16 16h32M16 26h32M16 36h20" stroke="var(--ern-hair2)" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" /><circle cx="46" cy="50" r="7" fill="#a6e22e" /></svg>
              <b>{t('ernEmpty', { n: rangeLabel })}</b>
              <span>{t('ernEmptyHint')}</span>
              {onQr && <button type="button" className="ern-sbtn" onClick={onQr}>{t('ernOpenQr')}</button>}
            </div>
          )}
          {g2.map((g) => (
            <div key={g.day}>
              <div className="ern-gl">{g.day}</div>
              {g.list.map((r) => {
                const x = r.status === 'cancelled'
                return (
                  <div className={`ern-hr${x ? ' x' : ''}`} key={r.id}>
                    <div className="ern-ext">{ext(r)}</div>
                    <div className="ern-m"><b>{r.customer_name || t('customer')}</b><small>{sub(r)}</small></div>
                    <div className="ern-a"><b>{rupees(Number(r.total))}</b><small>{x ? t(STATUS_TEXT[r.status]) : new Date(r.created_at).toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })}</small></div>
                  </div>
                )
              })}
            </div>
          ))}
          {more && <button type="button" className="btn ghost block" onClick={() => void loadHist(hist?.length || 0, Math.min(range, maxDays))}>{t('histMore')}</button>}
        </div>
      </section>
    )
  }

  return (
    <section>
      {!rows && (
        <div className="stats" aria-busy="true">
          <span className="sr-only">{t('loading')}</span>
          {cards.map((s) => (
            <div className="card stat skel-stat" key={s.label}>
              <div className="skel skel-line w40" />
              <div className="skel skel-num" />
              <div className="skel skel-line w60" />
            </div>
          ))}
        </div>
      )}
      {rows && <div className="stats">
        {cards.map((s) => s.lock ? (
          <button type="button" className="card stat stat-locked" key={s.label} onClick={onUpgrade}>
            <div className="small stat-label"><Icon name="lock" size={16} /> {t(s.label)}</div>
            <div className="big-num stat-lock"><Icon name="lock" size={30} /></div>
            <div className="small stat-sub"><span className="pro-badge">{t('planPro')}</span>{` ${t('seePlans')}`}</div>
          </button>
        ) : (
          <div className={`card stat${s.accent ? ' accent' : ''}`} key={s.label}>
            <div className="small stat-label"><Icon name={s.accent ? 'rupee' : 'chart'} size={16} /> {t(s.label)}</div>
            <div className="big-num">{rupees(s.v.total)}</div>
            <div className="small stat-sub">{tn('orders_one', 'orders_other', s.v.count)}</div>
            {s.accent && s.v.count > 0 && (
              <div className="small stat-paid">{t('paidToday', { paid: rupees(s.v.paid), left: rupees(Math.max(0, s.v.total - s.v.paid)) })}</div>
            )}
          </div>
        ))}
      </div>}
      <p className="small muted">{t('reportNote')}</p>

      <div className="card form-card history-card">
        <h2 className="card-title">{t('histTitle')}</h2>
        <p className="small muted">{t('histSub', { n: t(HIST_RANGES.find((r) => r.days === maxDays)?.label || 'h7d') })}</p>
        <div className="seg" role="group" aria-label={t('histTitle')}>
          {HIST_RANGES.map((r) => {
            const lk = r.days > maxDays
            return (
              <button key={r.days} type="button" className={!lk && range === r.days ? 'on' : ''} aria-pressed={!lk && range === r.days}
                onClick={() => (lk ? setLocked(r.days) : (setLocked(null), setRange(r.days)))}>
                {lk && <Icon name="lock" size={13} />}{t(r.label)}
              </button>
            )
          })}
        </div>
        {locked && lockedTier && (
          <div className="upgrade-prompt">
            <span><Icon name="lock" size={14} className="ico-inl" />{t('histLocked', { n: t(HIST_RANGES.find((r) => r.days === locked)!.label) })} <span className="pro-badge">{lockedTier === 'plus' ? t('planPlus') : t('planPro')}</span></span>
            <button type="button" className="btn primary small" onClick={onUpgrade}>{t('seePlans')}</button>
          </div>
        )}
        {histErr && <p className="notice error">{histErr}</p>}
        {!hist && !histErr && <QrLoadBlock small />}
        {hist && !hist.length && <p className="muted small">{t('histEmpty')}</p>}
        {groups.map((g) => (
          <div className="hist-day" key={g.day}>
            <div className="hist-date">{g.day}</div>
            <ul className="hist-list">
              {g.list.map((r) => (
                <li key={r.id}>
                  <span className="token-chip sm">#{r.token}</span>
                  <span className="hist-who">{r.customer_name || t('customer')}{r.counter_name ? ` · ${r.counter_name}` : ''}
                    <span className="small muted"> · {new Date(r.created_at).toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' })}</span></span>
                  <span className={`pill tiny s-${r.status}`}>{t(STATUS_TEXT[r.status])}</span>
                  <b className="hist-amt">{rupees(Number(r.total))}</b>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {more && <button type="button" className="btn ghost block" onClick={() => void loadHist(hist?.length || 0, Math.min(range, maxDays))}>{t('histMore')}</button>}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */

const KEEP_OPTIONS = [1, 3, 6, 12, 24, 48, 72, 168]

type SetKey = 'shop' | 'hours' | 'paper' | 'counters' | 'brand' | 'staff' | 'lock' | 'devices' | 'support'
/** Android phone Settings: grouped list (iOS-style); each row opens its section. */
/** Top of Settings: shop photo, name and the signed-in account (email, else phone). The whole card opens
 *  Shop details (it replaces the old "Shop details" row); a small pencil on the right hints at it.
 *  No shop logo (or it fails to load) -> the PrintQR app mark (public/icon.svg, same as the header). */
function ProfileCard({ shop, account, onEdit }: { shop: Shop; account: string; onEdit: () => void }) {
  const { t } = useI18n()
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [shop.logo_url])
  const name = (shop.name || '').trim()
  return (
    <button type="button" className="set-grp set-profile" onClick={onEdit}
      aria-label={[name, account, t('profileEditAria')].filter(Boolean).join(', ')}>
      <span className="set-profile-av" aria-hidden="true">
        {shop.logo_url && !broken
          ? <img src={shop.logo_url} alt="" onError={() => setBroken(true)} />
          : <img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="set-profile-app" />}
      </span>
      <span className="set-profile-txt">
        <strong className="set-profile-name" title={name}>{name}</strong>
        {account && <span className="set-profile-sub" title={account}>{account}</span>}
      </span>
      <span className="set-profile-edit" aria-hidden="true" title={t('profileEditAria')}>
        <Icon name="edit" size={18} />
      </span>
    </button>
  )
}

function SettingsHub({ plus, free, onOpen, onPlan, onLogout, version, profile }: {
  plus: boolean; free: boolean; onOpen: (k: SetKey) => void; onPlan: () => void; onLogout: () => void; version: string; profile?: ReactNode
}) {
  const { t, lang, setLang } = useI18n()
  const { pref, setTheme } = useTheme()
  const nav = useNavigate()
  const themeOrder: ThemePref[] = ['light', 'dark', 'system']
  const themeLbl: Record<ThemePref, Key> = { light: 'themeLight', dark: 'themeDark', system: 'themeAuto' }
  const Row = ({ icon, label, value, onClick, lock, lockPro }: { icon: string; label: string; value?: string; onClick: () => void; lock?: boolean; lockPro?: boolean }) => (
    <button type="button" className="set-row" onClick={onClick}>
      <span className="set-ic"><Icon name={icon} size={18} /></span>
      <span className="set-lbl">{label}</span>
      {lock && <span className="pro-badge">{t('planPlus')}</span>}
      {lockPro && <span className="pro-badge">{t('planPro')}</span>}
      {value && <span className="set-val">{value}</span>}
      <Icon name="chevr" size={18} />
    </button>
  )
  return (
    <div className="set-hub">
      {profile}
      <div className="set-grp-lbl">{t('setGrpShop')}</div>
      <div className="set-grp">
        <Row icon="clock" label={t('hoursTitle')} onClick={() => onOpen('hours')} />
        <Row icon="file" label={t('paperTitle')} onClick={() => onOpen('paper')} />
        <Row icon="qr" label={t('cTitle')} lockPro={free} onClick={() => onOpen('counters')} />
      </div>
      <div className="set-grp-lbl">{t('setGrpBiz')}</div>
      <div className="set-grp">
        <Row icon="star" label={t('tabPlan')} onClick={onPlan} />
        <Row icon="image" label={t('setBrand')} lock={!plus} onClick={() => onOpen('brand')} />
        <Row icon="user" label={t('staffTitle')} lock={!plus} onClick={() => onOpen('staff')} />
      </div>
      <div className="set-grp-lbl">{t('setGrpPref')}</div>
      <div className="set-grp">
        <Row icon="lock" label={t('lockCardTitle')} onClick={() => onOpen('lock')} />
        <Row icon="shield" label={t('devTitle')} onClick={() => onOpen('devices')} />
        <Row icon="type" label={t('language')} value={lang === 'hi' ? 'हिंदी' : 'English'} onClick={() => setLang(lang === 'hi' ? 'en' : 'hi')} />
        <Row icon={pref === 'dark' ? 'moon' : pref === 'light' ? 'sun' : 'auto'} label={t('theme')} value={t(themeLbl[pref])}
          onClick={() => setTheme(themeOrder[(themeOrder.indexOf(pref) + 1) % 3])} />
      </div>
      <div className="set-grp-lbl">{t('setGrpHelp')}</div>
      <div className="set-grp">
        <Row icon="mail" label={t('supTitle')} onClick={() => onOpen('support')} />
        <Row icon="shield" label={t('setPrivacy')} onClick={() => nav('/legal/privacy')} />
        <Row icon="info" label={t('setTerms')} onClick={() => nav('/legal/terms')} />
      </div>
      <button type="button" className="set-grp set-logout" onClick={onLogout}><Icon name="logout" size={18} /> {t('logout')}</button>
      {version && <p className="app-version">{version}</p>}
    </div>
  )
}

/** v52 (Pro / Plus): up to 4 saved UPI IDs. Tapping one makes it the active ID (customer Pay button + status page) at once. */
function UpiIdsField({ shop, onSaved, bare, onPicked }: { shop: Shop; onSaved: (s: Shop) => void; bare?: boolean; onPicked?: () => void }) {
  const { t, te } = useI18n()
  const list = shop.upi_ids?.length ? shop.upi_ids : shop.upi_id ? [shop.upi_id] : []
  const active = shop.upi_id || ''
  const [add, setAdd] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function put(ids: string[], act: string | null) {
    if (busy) return false
    setBusy(true); setErr('')
    const { data, error } = await supabase.from('shops').update({ upi_ids: ids, upi_id: act }).eq('id', shop.id).select().single()
    setBusy(false)
    if (error) { setErr(te(error)); return false }
    onSaved(data as Shop)
    return true
  }
  async function addId(v: string) {
    const id = v.trim()
    if (!validUpiId(id)) return setErr(t('upiListBad'))
    if (list.some((x) => x.toLowerCase() === id.toLowerCase())) return setErr(t('upiListDup'))
    if (list.length >= MAX_UPI_IDS) return setErr(t('upiListMax'))
    if (await put([...list, id], active || id)) setAdd('')
  }
  async function remove(id: string) {
    if (!await askConfirm(t('upiListRemoveAsk', { id }), { icon: 'trash' })) return
    const next = list.filter((x) => x !== id)
    await put(next, id === active ? next[0] ?? null : active || null)
  }
  return (
    <div className="field upi-list">
      {!bare && <span>{t('upiListTitle')} <span className="pro-badge">{t('planPro')}</span></span>}
      {list.length > 0 && (
        <div className="upi-rows" role="radiogroup" aria-label={t('upiListTitle')}>
          {list.map((id) => (
            <div key={id} className={`upi-row${id === active ? ' on' : ''}`}>
              <button type="button" role="radio" aria-checked={id === active} className="upi-pick" disabled={busy}
                onClick={async () => { if (id === active) return onPicked?.(); if (await put(list, id)) onPicked?.() }}>
                <span className="upi-dot" aria-hidden="true" />
                <code>{id}</code>
                {id === active && <span className="upi-on">{t('upiListActive')}</span>}
              </button>
              <button type="button" className="upi-del" aria-label={t('upiListRemove')} title={t('upiListRemove')} disabled={busy} onClick={() => void remove(id)}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      {list.length < MAX_UPI_IDS && (
        <div className="su-upi upi-add">
          <input value={add} onChange={(e) => { setAdd(e.target.value); setErr('') }} placeholder="shopname@okaxis" autoCapitalize="none" spellCheck={false}
            aria-label={t('upiListAdd')} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addId(add) } }} />
          <UpiScanButton onFound={(u) => void addId(u)} />
          <button type="button" className="btn" disabled={busy || !add.trim()} onClick={() => void addId(add)}>{t('upiListAdd')}</button>
        </div>
      )}
      <small className="hint">{err ? <span className="err-text">{err}</span> : t('upiListHint', { n: MAX_UPI_IDS })}</small>
    </div>
  )
}

function Settings({ shop, onSaved, onUpgrade }: { shop: Shop; onSaved: (s: Shop) => void; onUpgrade: () => void }) {
  const { t, tn, te } = useI18n()
  const tier = shopTier(shop)
  const cap = FILE_HOURS[tier]
  const [f, setF] = useState({
    name: shop.name,
    address: shop.address || '',
    phone: shop.phone || '',
    upi_id: shop.upi_id || '',
    google_review_url: shop.google_review_url || '',
    // QA #22: show the time files really stay (the plan caps it; the server uses the same cap)
    auto_delete_hours: fileHours(shop)
  })
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  // v25: networks this shop blocked from its orders ("Block sender" on an order)
  const [blocked, setBlocked] = useState(0)
  useEffect(() => {
    supabase.rpc('blocked_sender_count', { p_shop: shop.id }).then(({ data, error }) => { if (!error) setBlocked(Number(data) || 0) }, () => {})
  }, [shop.id])
  async function unblockAll() {
    if (!await askConfirm(t('unblockConfirm'), { icon: 'shield' })) return
    const { error } = await supabase.rpc('unblock_all_senders', { p_shop: shop.id })
    if (error) return setMsg({ text: te(error), error: true })
    setBlocked(0)
    setMsg({ text: t('unblockDone'), error: false })
  }
  const keepText = (h: number) => (h % 24 === 0 && h >= 48 ? tn('keepD_one', 'keepD_other', h / 24) : tn('hours_one', 'hours_other', h))
  const durText = (h: number) => (h % 24 === 0 && h >= 48 ? tn('durD_one', 'durD_other', h / 24) : tn('durH_one', 'durH_other', h))
  async function save(e: FormEvent) {
    e.preventDefault()
    const g = f.google_review_url.trim()
    if (tier !== 'free' && g && !/^https:\/\/\S+$/.test(g)) return setMsg({ text: t('gLinkBad'), error: true })
    const { data, error } = await supabase
      .from('shops')
      .update({
        name: f.name.trim(),
        address: f.address.trim() || null,
        phone: f.phone.trim() || null,
        // Pro / Plus manage UPI IDs in the list below (it saves on every tap)
        ...(tier === 'free' ? { upi_id: f.upi_id.trim() || null } : {}),
        auto_delete_hours: Number(f.auto_delete_hours),
        // only sent when changed, so saving works before the v49 database update has run
        ...(tier !== 'free' && g !== (shop.google_review_url || '') ? { google_review_url: g || null } : {})
      })
      .eq('id', shop.id)
      .select()
      .single()
    if (error) return setMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setMsg({ text: t('saved'), error: false })
  }
  return (
    <form id="shop-details" className="card form-card" onSubmit={save}>
      <h2 className="card-title">{t('settingsTitle')}</h2>
      <ShopPhotoField shop={shop} onSaved={onSaved} />
      <label className="field"><span>{t('shopName')}</span><input name="shop-name" required minLength={2} value={f.name}
        onInvalid={(e) => e.currentTarget.setCustomValidity(t('shopNameNeeded'))}
        onChange={(e) => { e.currentTarget.setCustomValidity(''); setF({ ...f, name: e.target.value }) }} /></label>
      <label className="field"><span>{t('address')}</span><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
      <div className="grid2">
        <label className="field"><span>{t('phone')}</span><input value={f.phone} inputMode="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        {tier === 'free' && <label className="field"><span>{t('upiId')}</span><input value={f.upi_id} onChange={(e) => setF({ ...f, upi_id: e.target.value })} placeholder="shopname@okaxis" /></label>}
      </div>
      {tier === 'free'
        ? <p className="hint small upi-pro-hint"><Icon name="lock" size={13} className="ico-inl" />{t('upiListFree')}{' '}<button type="button" className="link small" onClick={onUpgrade}>{t('seePlans')}</button></p>
        : <div className="upi-settings"><UpiIdsField shop={shop} onSaved={onSaved} /></div>}
      <label className="field">
        <span>{tier === 'free' && <Icon name="lock" size={13} className="ico-inl" />}{t('gLinkLabel')} <span className="pro-badge">{t('planPro')}</span></span>
        <input type="url" inputMode="url" maxLength={500} value={f.google_review_url} disabled={tier === 'free'}
          placeholder="https://g.page/r/..." onChange={(e) => setF({ ...f, google_review_url: e.target.value })} />
        <small className="hint">
          {tier === 'free' ? t('gLinkFree') : t('gLinkHint')}
          {tier === 'free' && <>{' '}<button type="button" className="link small" onClick={onUpgrade}>{t('seePlans')}</button></>}
        </small>
      </label>
      <label className="field">
        <span>{t('autoDeleteLabel')}</span>
        <select value={f.auto_delete_hours} onChange={(e) => setF({ ...f, auto_delete_hours: Number(e.target.value) })}>
          {Array.from(new Set([...KEEP_OPTIONS, f.auto_delete_hours])).sort((a, b) => a - b).map((h) => {
            const need = tierFor(FILE_HOURS, h)
            return (
              <option key={h} value={h} disabled={h > cap}>
                {keepText(h)}{h > cap ? ` · ${need === 'plus' ? t('planPlus') : t('planPro')}` : ''}
              </option>
            )
          })}
        </select>
        <small className="hint">
          {t('keepPlanHint', { time: durText(cap) })}
          {f.auto_delete_hours > cap && ` ${t('keepCapped', { time: durText(cap) })}`}
          {tier !== 'plus' && <>{' '}<button type="button" className="link small" onClick={onUpgrade}>{t('seePlans')}</button></>}
        </small>
      </label>
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      {blocked > 0 && (
        <p className="small muted blocked-row">
          {tn('blockedCount_one', 'blockedCount_other', blocked)}{' '}
          <button type="button" className="link small" onClick={() => void unblockAll()}>{t('unblockAll')}</button>
        </p>
      )}
      <button className="btn primary block lg">{t('save')}</button>
    </form>
  )
}

/* ------------------------------------------------------------------ */

/** Shop timings (all plans): opens / closes by itself at these times, India time (pg_cron, every 5 min). */
function HoursCard({ shop, onSaved }: { shop: Shop; onSaved: (s: Shop) => void }) {
  const { t, te, lang } = useI18n()
  const [h, setH] = useState<ShopHours>(() => normHours(shop.hours))
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { weekday: 'short' })
  const setDay = (d: number, patch: Partial<ShopHours['days'][string]>) =>
    setH((x) => ({ ...x, days: { ...x.days, [String(d)]: { ...x.days[String(d)], ...patch } } }))
  function copyMon() {
    const m = h.days['1']
    setH((x) => {
      const days = { ...x.days }
      for (const d of [2, 3, 4, 5, 6]) days[String(d)] = { ...m }
      return { ...x, days }
    })
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    const { data, error } = await supabase.from('shops').update({ hours: h }).eq('id', shop.id).select().single()
    if (error) return setMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setMsg({ text: h.enabled ? t('hoursSaved') : t('saved'), error: false })
  }
  return (
    <form className="card form-card" onSubmit={save}>
      <h2 className="card-title">{t('hoursTitle')}</h2>
      <p className="small muted">{t('hoursSub')}</p>
      <label className="check-row plain">
        <input type="checkbox" checked={h.enabled} onChange={(e) => setH({ ...h, enabled: e.target.checked })} />
        <span><strong>{t('hoursOn')}</strong></span>
      </label>
      {h.enabled && (
        <>
          <ul className="hours-list">
            {DAY_ORDER.map((d) => {
              const v = h.days[String(d)]
              return (
                <li key={d} className={v.closed ? 'is-closed' : ''}>
                  <span className="hours-day">{dayName(d)}</span>
                  <input type="time" value={v.open} disabled={v.closed} aria-label={`${dayName(d)} ${t('hoursOpen')}`} onChange={(e) => setDay(d, { open: e.target.value })} />
                  <span className="muted">–</span>
                  <input type="time" value={v.close} disabled={v.closed} aria-label={`${dayName(d)} ${t('hoursClose')}`} onChange={(e) => setDay(d, { close: e.target.value })} />
                  <label className="hours-closed small"><input type="checkbox" checked={v.closed} onChange={(e) => setDay(d, { closed: e.target.checked })} /> {t('hoursClosed')}</label>
                </li>
              )
            })}
          </ul>
          <button type="button" className="btn small" onClick={copyMon}>{t('hoursCopy')}</button>
          <p className="small muted">{t('hoursNote')}</p>
        </>
      )}
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      <button className="btn primary block lg">{t('save')}</button>
    </form>
  )
}

/** Paper stock (all plans, v23): sheets come off by themselves when an order is marked Done (database trigger). */
function PaperCard({ shop, onSaved }: { shop: Shop; onSaved: (s: Shop) => void }) {
  const { t, te } = useI18n()
  const REAM = 500
  const [on, setOn] = useState(shop.paper_sheets !== null && shop.paper_sheets !== undefined)
  const [unit, setUnit] = useState<'sheets' | 'reams'>('sheets')
  const [stock, setStock] = useState<string>(String(shop.paper_sheets ?? 0))
  const [low, setLow] = useState<string>(String(shop.paper_low_at ?? 200))
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  // Stock changed elsewhere (orders marked Done): show the new number unless the owner is typing one.
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (!dirty && shop.paper_sheets !== null && shop.paper_sheets !== undefined) {
      setStock(String(unit === 'reams' ? shop.paper_sheets / REAM : shop.paper_sheets))
    }
  }, [shop.paper_sheets]) // eslint-disable-line react-hooks/exhaustive-deps
  const sheets = Math.max(0, Math.min(10000000, Math.round((Number(stock) || 0) * (unit === 'reams' ? REAM : 1))))
  function switchUnit(u: 'sheets' | 'reams') {
    if (u === unit) return
    setStock(String(u === 'reams' ? sheets / REAM : sheets))
    setUnit(u)
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    const { data, error } = await supabase.from('shops')
      .update({ paper_sheets: on ? sheets : null, paper_low_at: Math.max(0, Math.min(10000000, Math.round(Number(low) || 0))) })
      .eq('id', shop.id).select().single()
    if (error) return setMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setDirty(false)
    setMsg({ text: t('saved'), error: false })
  }
  const current = shop.paper_sheets
  return (
    <form className="card form-card" onSubmit={save}>
      <h2 className="card-title">{t('paperTitle')}</h2>
      <p className="small muted">{t('paperSub')}</p>
      <label className="check-row plain">
        <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setDirty(true) }} />
        <span><strong>{t('paperOn')}</strong></span>
      </label>
      {on && (
        <>
          {current !== null && current !== undefined && (
            <p className={`notice${current < (shop.paper_low_at ?? 200) ? ' error' : ''}`}>
              {current < (shop.paper_low_at ?? 200) ? t('paperLow', { n: current }) : t('paperNow', { n: current })}
            </p>
          )}
          <div className="field">
            <span>{t('paperStock')}</span>
            <div className="paper-units">
              <input type="number" min={0} step={unit === 'reams' ? 0.5 : 1} inputMode="decimal" value={stock} aria-label={t('paperStock')}
                onChange={(e) => { setStock(e.target.value); setDirty(true) }} />
              <div className="seg" role="group" aria-label={t('paperStock')}>
                <button type="button" className={unit === 'sheets' ? 'on' : ''} aria-pressed={unit === 'sheets'} onClick={() => switchUnit('sheets')}>{t('paperUnitSheets')}</button>
                <button type="button" className={unit === 'reams' ? 'on' : ''} aria-pressed={unit === 'reams'} onClick={() => switchUnit('reams')}>{t('paperUnitReams')}</button>
              </div>
              <button type="button" className="btn small" onClick={() => { setStock(String(unit === 'reams' ? sheets / REAM + 1 : sheets + REAM)); setDirty(true) }}>{t('paperAddReam')}</button>
            </div>
            {unit === 'reams' && <small className="hint">= {sheets} {t('paperUnitSheets')}</small>}
          </div>
          <label className="field">
            <span>{t('paperLowAt')}</span>
            <input type="number" min={0} step={1} inputMode="numeric" value={low} onChange={(e) => { setLow(e.target.value); setDirty(true) }} />
          </label>
        </>
      )}
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      <button className="btn primary block lg">{t('save')}</button>
    </form>
  )
}

/** Plus: own colour + logo on the customer pages, no PrintQR branding there. */
function BrandCard({ shop, plus, onSaved, onUpgrade }: { shop: Shop; plus: boolean; onSaved: (s: Shop) => void; onUpgrade: () => void }) {
  const { t, te } = useI18n()
  const [color, setColor] = useState<string>(shop.brand_color || '')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  async function save(c: string | null) {
    setColor(c || '')
    const { data, error } = await supabase.from('shops').update({ brand_color: c }).eq('id', shop.id).select().single()
    if (error) return setMsg({ text: te(error), error: true })
    onSaved(data as Shop)
    setMsg({ text: t('saved'), error: false })
  }
  return (
    <div className={`card form-card${plus ? '' : ' is-locked'}`}>
      <h2 className="card-title">{plus ? null : <Icon name="lock" size={14} className="ico-inl" />}{t('brandTitle')} <span className="pro-badge">{t('planPlus')}</span></h2>
      <p className="small muted">{t('brandSub')}</p>
      <fieldset disabled={!plus} className="qd-fields">
        <div className="field">
          <span>{t('brandColor')}</span>
          <div className="swatches" role="group" aria-label={t('brandColor')}>
            <button type="button" className={`swatch-btn sw-default${!color ? ' on' : ''}`} aria-pressed={!color} title={t('qdDefault')} onClick={() => void save(null)}>A</button>
            {BRAND_SWATCHES.map((c) => (
              <button key={c} type="button" className={`swatch-btn${color === c ? ' on' : ''}`} style={{ background: c }} aria-pressed={color === c} aria-label={c} onClick={() => void save(c)} />
            ))}
            <label className="swatch-custom" title={t('brandCustom')}>
              <input type="color" value={validHex(color) ? color : '#3f6212'} onChange={(e) => setColor(e.target.value)} onBlur={(e) => void save(e.target.value)} aria-label={t('brandCustom')} />
            </label>
          </div>
        </div>
        <p className="small muted">{t('brandLogoHint')}</p>
        {validHex(color) && (
          <div className="brand-preview" style={{ background: color, color: inkOn(color) }}>
            <ShopAvatar shop={shop} size={32} /> <strong>{shop.name}</strong>
          </div>
        )}
      </fieldset>
      {!plus && (
        <div className="upgrade-prompt">
          <span><Icon name="lock" size={14} className="ico-inl" />{t('brandLocked')} <span className="pro-badge">{t('planPlus')}</span></span>
          <button type="button" className="btn primary small" onClick={onUpgrade}>{t('seePlans')}</button>
        </div>
      )}
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
    </div>
  )
}

type StaffRow = { id: string; email: string; user_id: string | null; accepted_at: string | null }

/** Plus: staff logins. Staff sign in with their own email and see only the Orders page of this shop. */
function StaffCard({ shop, plus, onUpgrade }: { shop: Shop; plus: boolean; onUpgrade: () => void }) {
  const { t, te } = useI18n()
  const [list, setList] = useState<StaffRow[] | null>(null)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('shop_staff').select('id,email,user_id,accepted_at').eq('shop_id', shop.id).order('created_at')
    setList(error ? [] : ((data || []) as StaffRow[]))
  }, [shop.id])
  useEffect(() => { if (plus) void load() }, [plus, load])
  async function add(e: FormEvent) {
    e.preventDefault()
    const v = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return setMsg({ text: t('staffBadEmail'), error: true })
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.from('shop_staff').insert({ shop_id: shop.id, email: v })
    setBusy(false)
    if (error) return setMsg({ text: error.code === '23505' ? t('staffDup') : te(error), error: true })
    setEmail('')
    setMsg({ text: t('staffAdded', { email: v }), error: false })
    void load()
  }
  async function remove(r: StaffRow) {
    if (!await askConfirm(t('staffRemoveAsk', { email: r.email }), { icon: 'user' })) return
    const { error } = await supabase.from('shop_staff').delete().eq('id', r.id)
    if (error) return setMsg({ text: te(error), error: true })
    void load()
  }
  return (
    <div className={`card form-card${plus ? '' : ' is-locked'}`}>
      <h2 className="card-title">{plus ? null : <Icon name="lock" size={14} className="ico-inl" />}{t('staffTitle')} <span className="pro-badge">{t('planPlus')}</span></h2>
      <p className="small muted">{t('staffSub')}</p>
      {plus ? (
        <>
          {list && list.length > 0 && (
            <ul className="counter-list">
              {list.map((r) => (
                <li key={r.id}>
                  <span className="staff-email">{r.email} <span className={`pill tiny ${r.user_id ? 's-done' : 's-received'}`}>{r.user_id ? t('staffActive') : t('staffPending')}</span></span>
                  <div className="counter-actions">
                    <button type="button" className="btn small danger-outline" onClick={() => void remove(r)}>{t('staffRemove')}</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <form className="counter-add" onSubmit={add}>
            <input type="email" value={email} maxLength={200} placeholder={t('staffEmailPh')} aria-label={t('staffEmailPh')} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn primary" disabled={busy || !email.trim()}>{t('staffAdd')}</button>
          </form>
          <p className="small muted">{t('staffHow')}</p>
        </>
      ) : (
        <div className="upgrade-prompt">
          <span><Icon name="lock" size={14} className="ico-inl" />{t('staffLocked')} <span className="pro-badge">{t('planPlus')}</span></span>
          <button type="button" className="btn primary small" onClick={onUpgrade}>{t('seePlans')}</button>
        </div>
      )}
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
    </div>
  )
}

const MAX_COUNTERS = 20

function CountersCard({ shop, counters, usable, locked, limit, needPlus, v2, onChanged, onUpgrade, onShowQr }: {
  shop: Shop
  counters: Counter[]
  /** How many of `counters` (oldest first) can be used. The rest are locked on the Free plan. */
  usable: number
  /** Free plan: no new counters beyond the free limit. */
  locked: boolean
  /** How many counters the plan allows adding up to (Free setting, Pro 2, Plus Infinity). */
  limit: number
  /** On Pro already: the next step is Plus. */
  needPlus: boolean
  v2: boolean
  onChanged: () => Promise<void> | void
  onUpgrade: () => void
  onShowQr: (id: string) => void
}) {
  const { t, te } = useI18n()
  const [names, setNames] = useState<Record<string, string>>({})
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)

  async function run(fn: () => PromiseLike<{ error: unknown }>, ok: Key): Promise<boolean> {
    setBusy(true)
    setMsg(null)
    const { error } = await fn()
    setBusy(false)
    if (error) {
      setMsg({ text: te(error), error: true })
      return false
    }
    setMsg({ text: t(ok), error: false })
    await onChanged()
    return true
  }

  function add(e: FormEvent) {
    e.preventDefault()
    const name = newName.trim().slice(0, 40)
    if (!name) return
    void run(() => supabase.from('counters').insert({ shop_id: shop.id, name }), 'cAdded').then((ok) => ok && setNewName(''))
  }

  function rename(c: Counter) {
    const name = (names[c.id] ?? c.name).trim().slice(0, 40)
    if (!name || name === c.name) return
    void run(() => supabase.from('counters').update({ name }).eq('id', c.id), 'saved')
  }

  async function remove(c: Counter) {
    if (!await askConfirm(t('cConfirmDelete', { name: c.name }), { icon: 'trash' })) return
    void run(() => supabase.from('counters').delete().eq('id', c.id), 'cDeleted')
  }

  return (
    <div className="card form-card">
      <h2 className="card-title">{t('cTitle')}</h2>
      <p className="small muted">{t('cSub')}</p>
      {!v2 ? (
        <p className="notice">{t('cNeedsUpdate')}</p>
      ) : (
        <>
          {counters.length > 0 && (
            <ul className="counter-list">
              {counters.map((c, i) => i < usable ? (
                <li key={c.id}>
                  <input value={names[c.id] ?? c.name} maxLength={40} aria-label={t('cName')}
                    onChange={(e) => setNames({ ...names, [c.id]: e.target.value })}
                    onBlur={() => rename(c)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); rename(c) } }} />
                  <div className="counter-actions">
                    <button type="button" className="btn small soft" onClick={() => onShowQr(c.id)}>{t('cQr')}</button>
                    <button type="button" className="btn small danger-outline" onClick={() => remove(c)} disabled={busy}>{t('cDelete')}</button>
                  </div>
                </li>
              ) : (
                <li key={c.id} className="counter-locked">
                  <span className="counter-locked-name"><Icon name="lock" size={14} className="ico-inl" />{c.name} <span className="small muted">· {t('cLocked')}</span></span>
                  <div className="counter-actions">
                    <button type="button" className="btn small soft" onClick={onUpgrade}>{t('seePlans')}</button>
                    <button type="button" className="btn small danger-outline" onClick={() => remove(c)} disabled={busy}>{t('cDelete')}</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {counters.length >= limit ? (
            <div className="upgrade-prompt">
              <span><Icon name="lock" size={14} className="ico-inl" />{needPlus ? t('cUpgradePlus') : t('cUpgradePrompt')} <span className="pro-badge">{needPlus ? t('planPlus') : t('planPro')}</span></span>
              <button type="button" className="btn primary small" onClick={onUpgrade}>{t('seePlans')}</button>
            </div>
          ) : counters.length < MAX_COUNTERS && (
            <form className="counter-add" onSubmit={add}>
              <input value={newName} maxLength={40} placeholder={t('cNamePh')} aria-label={t('cName')}
                onChange={(e) => setNewName(e.target.value)} />
              <button className="btn primary" disabled={busy || !newName.trim()}>{t('cAdd')}</button>
            </form>
          )}
          <p className="small muted">{t('cMainHint')}</p>
        </>
      )}
      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ */

/** Free / Pro / Plus side by side (v17 feature table). true / false = tick / dash, a Key = text. */
const COMPARE: { label: Key; v: [boolean | Key, boolean | Key, boolean | Key] }[] = [
  { label: 'cmpKeep', v: ['cmp1h', 'cmp24h', 'cmp7d'] },
  { label: 'cmpOrderSize', v: ['cmp50mb', 'cmp100mb', 'cmp200mb'] },
  { label: 'cmpOrdersDay', v: ['cmpUnlimited', 'cmpUnlimited', 'cmpUnlimited'] },
  { label: 'cmpHistory', v: ['cmp7days', 'cmp6m', 'cmp1y'] },
  { label: 'cmpTimings', v: [true, true, true] },
  { label: 'cmpExtras', v: [true, true, true] },
  { label: 'cmpReady', v: [true, true, true] },
  { label: 'cmpDirectPrint', v: [true, true, true] },
  { label: 'cmpPaper', v: [true, true, true] },
  { label: 'cmpAutoPrint', v: [false, true, true] },
  { label: 'cmpQrDesign', v: [false, true, true] },
  { label: 'cmpDynQr', v: [false, true, true] },
  { label: 'cmpPassport', v: [false, true, true] },
  { label: 'cmpIdcard', v: [false, true, true] },
  { label: 'cmpNoAdsCust', v: [false, true, true] },
  { label: 'cmpNoAdsYou', v: [false, false, true] },
  { label: 'cmpNoBranding', v: [false, false, true] },
  { label: 'cmpOwnBrand', v: [false, false, true] },
  { label: 'cmpStaff', v: [false, false, true] }
]

function PlanCompare({ current }: { current: PlanTier }) {
  const { t } = useI18n()
  const tiers: PlanTier[] = ['free', 'pro', 'plus']
  const name = (x: PlanTier) => (x === 'plus' ? t('planPlus') : x === 'pro' ? t('planPro') : t('planFree'))
  return (
    <div className="card plan-compare">
      <h2 className="card-title">{t('cmpTitle')}</h2>
      <div className="cmp-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">{t('cmpTitle')}</span></th>
              {tiers.map((x) => <th key={x} scope="col" className={x === current ? 'is-current' : ''}>{name(x)}{x === current && <span className="cmp-you">{t('cmpYou')}</span>}</th>)}
            </tr>
          </thead>
          <tbody>
            {COMPARE.map((r) => (
              <tr key={r.label}>
                <th scope="row">{t(r.label)}</th>
                {r.v.map((v, i) => (
                  <td key={i} className={tiers[i] === current ? 'is-current' : ''}>
                    {/* QA #26: ticks and dashes read as "Included" / "Not included" */}
                    {v === true ? <><Icon name="check" size={16} stroke={3} className="cmp-yes" /><span className="sr-only">{t('cmpYesA11y')}</span></>
                      : v === false ? <><span className="cmp-no" aria-hidden="true">—</span><span className="sr-only">{t('cmpNoA11y')}</span></> : t(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const ENDED = ['cancelled', 'completed', 'expired']

/** Plan tab: one row per Razorpay payment (v33 billing_payments) with a PDF receipt. Hidden when there are none. */
function PaymentsList({ shop }: { shop: Shop }) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<BillingPayment[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState(false)

  useEffect(() => {
    let live = true
    supabase
      .from('billing_payments')
      .select('payment_id,subscription_id,tier,period,amount,currency,paid_at,period_start,period_end')
      .eq('shop_id', shop.id)
      .order('paid_at', { ascending: false })
      .limit(60)
      .then(({ data, error }) => {
        // Before the v33 database update the table does not exist: show nothing.
        if (live) setRows(error ? [] : ((data || []) as BillingPayment[]))
      })
    return () => { live = false }
  }, [shop.id, shop.plan_expires_at])

  if (!rows?.length) return null
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' })

  async function get(p: BillingPayment) {
    setBusy(p.payment_id)
    setErr(false)
    try {
      await downloadReceipt(p, shop.name)
    } catch (e) {
      console.error(e)
      setErr(true)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="card pay-list">
      <h3 className="card-title">{t('payListTitle')}</h3>
      <ul>
        {rows.map((p) => (
          <li key={p.payment_id}>
            <div className="pay-main">
              <b>{p.tier === 'plus' ? t('planPlus') : t('planPro')}{p.period ? ` · ${p.period === 'yearly' ? t('planYearly') : t('planMonthly')}` : ''}</b>
              <span className="small muted">{day(p.paid_at)} · {money(p)}</span>
            </div>
            <button type="button" className="btn small" disabled={busy !== null} onClick={() => void get(p)}>
              {busy === p.payment_id ? t('pleaseWait') : t('payReceipt')}
            </button>
          </li>
        ))}
      </ul>
      {err && <p className="notice error">{t('payReceiptFail')}</p>}
      <p className="small muted">{t('payListNote', { seller: SELLER })}</p>
    </div>
  )
}

function PlanTab({ shop, email, contact, onChanged }: { shop: Shop; email?: string; contact?: string; onChanged: () => Promise<void> | void }) {
  const couponsOn = useAppSettings().coupons_enabled !== false
  const { t, te, lang } = useI18n()
  const [busy, setBusy] = useState<string | null>(null)
  const [period, setPeriod] = useState<Period>('yearly')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  // v40 % off code checked by the server; applied server side when paying (the code is all the browser sends).
  const [deal, setDeal] = useState<CouponDeal | null>(null)

  if (!plansReady(shop)) {
    return (
      <div className="card form-card">
        <h2 className="card-title">{t('planTitle')}</h2>
        <p className="notice">{t('planNeedsUpdate')}</p>
      </div>
    )
  }

  const pro = shopIsPro(shop)
  const plus = shopIsPlus(shop)
  const ended = ENDED.includes(shop.subscription_status || '')
  const until = shop.plan_expires_at
    ? new Date(shop.plan_expires_at).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : ''
  const periodText = shop.plan_period === 'yearly' ? t('planYearly') : t('planMonthly')

  function errText(e: unknown): string {
    const code = (e as { code?: string }).code
    if (code === 'already_pro') return t('planAlreadyPro')
    if (code === 'needs_migration') return t('planNeedsUpdate')
    if (code === 'checkout_load_failed') return t('planCheckoutFail')
    if (code === 'not_deployed' || code === 'missing_env') return t('planNotReady')
    if (code && code.startsWith('coupon_')) {
      const k: Record<string, Key> = { coupon_expired: 'cpExpired', coupon_used_up: 'cpUsedUp', coupon_already: 'cpAlready', coupon_too_many: 'cpTooMany',
        coupon_not_for_plan: 'cpNotForPlan', coupon_offer_failed: 'cpOfferFail', coupon_tier_higher_than_paid: 'cpTierHigher', coupon_tier_lower_than_paid: 'cpTierLower' }
      return t(k[code] || 'cpNotFound')
    }
    return te(e)
  }

  /** The code's price for this tier + period (paise), or null when the code is not for it. */
  function dealFor(tier: Tier, p: Period): { base: number; amount: number } | null {
    if (!deal || !deal.tiers.includes(tier) || !deal.periods.includes(p)) return null
    return deal.prices[tier]?.[p] || null
  }

  async function upgrade(tier: Tier) {
    // Pro -> Plus: the Pro subscription stops at once; its unused days are added to Plus as extra days (server side).
    if (pro && tier === 'plus' && !await askConfirm(t('planUpgradeConfirm'), { danger: false, icon: 'star' })) return
    setBusy(tier)
    setMsg(null)
    try {
      const desc = `PrintQR ${tier === 'plus' ? 'Plus' : 'Pro'} · ${period === 'yearly' ? t('planYearly') : t('planMonthly')}`
      const d = dealFor(tier, period)
      const ok = await startUpgrade(period, { email, contact, description: d && deal ? `${desc} · ${deal.code}` : desc }, tier, d && deal ? deal.code : undefined)
      if (ok) {
        if (d) setDeal(null)
        setMsg({ text: t('planActivated'), error: false })
        await onChanged()
      } else {
        // QA #24: closing the checkout said nothing
        setMsg({ text: t('planCheckoutClosed'), error: false })
      }
    } catch (e) {
      setMsg({ text: errText(e), error: true })
    } finally {
      setBusy(null)
    }
  }

  async function cancel() {
    if (!await askConfirm(t('planConfirmCancel', { date: until }), { icon: 'star' })) return
    setBusy('cancel')
    setMsg(null)
    try {
      await callFn('cancel-subscription')
      setMsg({ text: t('planCancelledUntil', { date: until }), error: false })
      await onChanged()
    } catch (e) {
      setMsg({ text: errText(e), error: true })
    } finally {
      setBusy(null)
    }
  }

  const per = period === 'yearly' ? t('perYear') : t('perMonth')
  const cards: { tier: Tier; feats: Key[] }[] = [
    { tier: 'pro', feats: ['planFeatDynQr', 'planFeatNoAdsCust', 'planFeatPassport', 'planFeatIdcard', 'planFeatCounters2', 'planFeatKeep24h', 'planFeatOrder100', 'planFeatHist6m', 'planFeatQrDesign', 'planFeatAutoPrint'] },
    { tier: 'plus', feats: ['planFeatAllPro', 'planFeatNoAdsAll', 'planFeatCounters', 'planFeatKeep7d', 'planFeatOrder200', 'planFeatHist1y', 'planFeatNoBranding', 'planFeatOwnBrand', 'planFeatStaff'] }
  ]
  // Free: both plans. Pro: only the upgrade to Plus. Plus: nothing to buy.
  const shown = cards.filter((c) => (!pro ? true : !plus && c.tier === 'plus'))

  return (
    <section>
      <div className={`card plan-current${pro ? ' is-pro' : ''}`}>
        <div className="plan-current-top">
          <div>
            <div className="small muted">{t('planTitle')}</div>
            <h2 className="plan-name">{plus ? t('planPlus') : pro ? t('planPro') : t('planFree')} {pro && <span className="pro-badge">{periodText}</span>}</h2>
          </div>
          <span className="plan-icon" aria-hidden="true"><Icon name={pro ? 'star' : 'store'} size={26} /></span>
        </div>
        {pro ? (
          <>
            <p>{ended ? t('planCancelledUntil', { date: until }) : t('planProUntil', { date: until })}</p>
            {!ended && <p className="small muted">{t('planRenews', { period: periodText })}</p>}
            {ended && <p className="small muted">{t('planResubNote')}</p>}
          </>
        ) : (
          <p className="muted">{t('planFreeSub')}</p>
        )}
      </div>

      {couponsOn && <CouponBox onDone={onChanged} deal={deal} onDeal={(d) => { setDeal(d); setMsg(null); if (d && d.periods.length === 1) setPeriod(d.periods[0]) }} />}

      {shown.length > 0 && (
        <>
          <div className="seg plan-period-toggle" role="group" aria-label={t('planTitle')}>
            {(['monthly', 'yearly'] as Period[]).map((p) => (
              <button key={p} type="button" className={period === p ? 'on' : ''} aria-pressed={period === p}
                onClick={() => setPeriod(p)}>
                {p === 'yearly' ? t('planYearly') : t('planMonthly')}
              </button>
            ))}
          </div>
          <div className="plan-grid">
            {shown.map((c) => {
              const d = dealFor(c.tier, period)
              // Auto mode: the server's discounted price. Offer mode: Razorpay shows the offer at payment.
              const cut = d && deal?.mode === 'auto' && d.amount < d.base ? d.amount / 100 : null
              const price = cut ?? TIER_PRICES[c.tier][period]
              const priceText = Number.isInteger(price) ? String(price) : price.toFixed(2)
              const name = c.tier === 'plus' ? t('planPlus') : t('planPro')
              return (
                <div key={c.tier} className={`card plan-card${c.tier === 'plus' ? ' best' : ''}`}>
                  {period === 'yearly' && <span className="plan-save">{t('planOff', { n: yearlyOff(c.tier) })}</span>}
                  <div className="small muted plan-period">{name}</div>
                  <div className="plan-price">{cut !== null && <s className="plan-cut">₹{TIER_PRICES[c.tier][period]}</s>}₹{priceText}<span>{per}</span></div>
                  {d && deal && <div className="small plan-deal">{deal.mode === 'auto' ? t('cpCardAuto', { code: deal.code, n: deal.percent ?? 0 }) : t('cpCardOffer', { code: deal.code })}</div>}
                  {deal && !d && <div className="small muted plan-deal">{t('cpNotForThis', { code: deal.code })}</div>}
                  {period === 'yearly' && <div className="small muted plan-was"><s>₹{TIER_PRICES[c.tier].monthly * 12}</s> · ₹{TIER_PRICES[c.tier].monthly}{t('perMonth')}</div>}
                  <ul className="plan-feats">
                    {c.feats.map((f) => <li key={f}><Icon name="check" size={16} stroke={3} /> {t(f)}</li>)}
                  </ul>
                  <button type="button" className={`btn block lg${c.tier === 'plus' ? ' primary' : ''}`} disabled={busy !== null}
                    onClick={() => void upgrade(c.tier)}>
                    {busy === c.tier ? t('pleaseWait') : `${pro ? t('planUpgradePlus') : c.tier === 'plus' ? t('planGetPlus') : t('planGetPro')} · ₹${priceText}${per}`}
                  </button>
                  {pro && c.tier === 'plus' && <p className="small muted">{t('planUpgradeCredit')}</p>}
                </div>
              )
            })}
          </div>
        </>
      )}

      {msg && <p className={`notice${msg.error ? ' error' : ' success'}`}>{msg.text}</p>}
      {shown.length > 0 && <p className="small muted">{t('planPayNote')}</p>}
      <PlanCompare current={plus ? 'plus' : pro ? 'pro' : 'free'} />
      <PaymentsList shop={shop} />

      {pro && !ended && shop.razorpay_subscription_id && (
        <button type="button" className="btn danger-outline" disabled={busy !== null} onClick={() => void cancel()}>
          {busy === 'cancel' ? t('pleaseWait') : t('planCancel')}
        </button>
      )}
    </section>
  )
}

/** v41: the server checked each file's pages. Corrected / unverified files get a warning for the shop. */
function PagesCheck({ f }: { f: OrderFile }) {
  const { t } = useI18n()
  if (f.pages_status === 'corrected') {
    const said = f.item_kind === 'passport' ? f.claimed_pages : (f.claimed_total_pages ?? f.claimed_pages)
    const has = f.pages_real ?? f.total_pages
    return (
      <p className="pages-check is-fixed" role="note">
        <Icon name="alert" size={14} className="ico-inl" />
        <span>
          {said != null && said !== has ? t('pvCorrected', { c: said, n: has }) : t('pvCorrected', { c: f.claimed_pages ?? '?', n: f.pages_to_print })}
          {f.claimed_price != null && Number(f.claimed_price) !== Number(f.price) && (
            <> · {t('pvPriceWas', { old: rupees(Number(f.claimed_price)), now: rupees(Number(f.price)) })}</>
          )}
        </span>
      </p>
    )
  }
  if (f.pages_status === 'unverified') {
    const why = f.pages_note === 'office' ? t('pvWhyOffice')
      : f.pages_note === 'encrypted' ? t('pvWhyEncrypted')
      : f.pages_note === 'too_big' || f.pages_note === 'too_complex' || f.pages_note === 'timeout' ? t('pvWhyBig')
      : f.pages_note === 'unreadable' ? t('pvWhyBroken') : null
    return (
      <p className="pages-check is-unverified" role="note">
        <Icon name="alert" size={14} className="ico-inl" />
        <span>{t('pvUnverified')}{why ? ` (${why})` : ''}</span>
      </p>
    )
  }
  return null
}

/** v41: one small flag next to the order total when any file was corrected or could not be checked. */
function PagesFlag({ files }: { files?: OrderFile[] | null }) {
  const { t } = useI18n()
  const list = files || []
  if (list.some((f) => f.pages_status === 'unverified')) return <span className="pill tiny pages-flag is-unverified">{t('pvOrderWarn')}</span>
  if (list.some((f) => f.pages_status === 'corrected')) return <span className="pill tiny pages-flag is-fixed">{t('pvOrderFixed')}</span>
  return null
}
