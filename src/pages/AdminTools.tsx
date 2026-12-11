import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import Icon from '../components/Icon'
import { supabase } from '../lib/supabase'
import { useI18n } from '../lib/i18n'
import type { Key } from '../lib/i18n'
import { routeHref } from '../lib/router'
import { callFn } from '../lib/billing'
import { rupees } from '../lib/pricing'
import { ask as askConfirm } from '../components/ConfirmHost'
import { SkelList, SkelStats } from '../components/Skeletons'
import { CodeDialog, fmtBytes, fmtDate } from './AdminTabs'

/* v39 admin tools: error viewer, growth graphs + CSV export, support inbox, coupon codes, reach (expiring plans,
   inactive shops, targeted push), view as shop, admin roles, backup status, admin new-device check.
   Every RPC checks is_admin() / is_owner_admin() in SQL; the page only hides what a role cannot use. */

type Msg = (m: { text: string; error?: boolean } | null) => void

function useDT() {
  const { lang } = useI18n()
  return (s: string | null | undefined) => s
    ? new Date(s).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—'
}

/** Modal sheet (same look as the bell). */
function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { t } = useI18n()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="adm-notif-back no-print" onClick={onClose}>
      <div className="adm-notif adx-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-notif-head">
          <b className="admin-ellipsis">{title}</b>
          <button type="button" className="menu-btn" onClick={onClose} aria-label={t('close')}><Icon name="x" size={20} /></button>
        </div>
        <div className="adm-notif-list adx-sheet-body">{children}</div>
      </div>
    </div>
  )
}

/* ---------------- Admin login from a new device ---------------- */

const DEVICE_KEY = 'pq_admin_device'
/** Records this browser / phone for the signed-in admin (once per page load). A new device alerts every admin. */
export function recordAdminDevice(): void {
  try {
    let id = localStorage.getItem(DEVICE_KEY) || ''
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      const b = new Uint8Array(16)
      crypto.getRandomValues(b)
      id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(DEVICE_KEY, id)
    }
    void supabase.rpc('admin_device_seen', { p_device: id, p_ua: navigator.userAgent.slice(0, 300) }).then(() => undefined, () => undefined)
  } catch { /* private mode etc. */ }
}

/* ---------------- Backup status (Overview) ---------------- */

type BackupStatus = { last: { ran_at: string; status: string; size_bytes: number | null } | null; last_ok: { ran_at: string; size_bytes: number | null } | null }

export function BackupCard() {
  const { t } = useI18n()
  const dt = useDT()
  const [b, setB] = useState<BackupStatus | null | undefined>(undefined)
  useEffect(() => {
    supabase.rpc('admin_backup_status').then(({ data, error }) => setB(error ? null : (data as BackupStatus)), () => setB(null))
  }, [])
  if (b === null) return null // before v39 SQL
  const okAt = b?.last_ok?.ran_at
  const stale = !!b && (!okAt || Date.now() - new Date(okAt).getTime() > 36 * 3600 * 1000)
  const st = b?.last?.status
  return (
    <div className={`card stat stat-wide${stale ? ' warn' : ''}`}>
      <div className="small stat-label">{t('adxBackup')}</div>
      <div className="big-num small-num">{b === undefined ? '…' : okAt ? dt(okAt) : '—'}</div>
      <div className="small stat-sub">
        {b === undefined ? '' : !b.last ? t('adxBackupNone') : t('adxBackupLine', {
          size: b.last_ok?.size_bytes ? fmtBytes(Number(b.last_ok.size_bytes)) : '—',
          status: st === 'ok' ? t('adxBackupOk') : st === 'failed' ? t('adxBackupFailed') : t('adxBackupSkipped')
        })}
      </div>
    </div>
  )
}

/* ---------------- Error viewer ---------------- */

type ErrItem = { at: string; source: string; route: string | null; version: string | null; ua: string | null; stack: string | null }
type ErrGroup = { message: string; count: number; first_seen: string; last_seen: string; sources: string[]; items: ErrItem[] }
const SRC_KEY: Record<string, Key> = { 'client-web': 'adxSrcWeb', 'client-app': 'adxSrcApp', 'client-desktop': 'adxSrcDesktop' }

function shortUa(ua: string | null): string {
  if (!ua) return '—'
  const app = /PrintQR(?:App)?\/[\w.]+/.exec(ua)?.[0]
  const os = /Android [\d.]+|iPhone OS [\d_]+|Windows NT [\d.]+|Mac OS X [\d_]+|Linux/.exec(ua)?.[0]
  const br = /(Edg|Chrome|Firefox|Version)\/[\d]+/.exec(ua)?.[0]
  return [app, os, br].filter(Boolean).join(' · ') || ua.slice(0, 60)
}

export function AdminErrors({ onMsg }: { onMsg: Msg }) {
  const { t, tn, teRaw } = useI18n()
  const dt = useDT()
  const [hours, setHours] = useState(24)
  const [rows, setRows] = useState<ErrGroup[] | null>(null)
  const [open, setOpen] = useState<ErrGroup | null>(null)
  useEffect(() => {
    setRows(null)
    supabase.rpc('admin_client_errors', { p_hours: hours }).then(({ data, error }) => {
      if (error) { onMsg({ text: teRaw(error), error: true }); setRows([]); return }
      setRows((data || []) as ErrGroup[])
    })
  }, [hours, onMsg, teRaw])
  const total = rows ? rows.reduce((s, r) => s + r.count, 0) : 0
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxErrors')}</h2>
      <p className="small muted">{t('adxErrorsHint')}</p>
      <div className="seg" role="group" aria-label={t('adxErrors')}>
        {[24, 168].map((h) => (
          <button type="button" key={h} className={hours === h ? 'on' : ''} aria-pressed={hours === h} onClick={() => setHours(h)}>
            {h === 24 ? t('adx24h') : t('adx7d')}
          </button>
        ))}
      </div>
      {!rows ? <SkelList /> : rows.length === 0 ? <p className="muted">{t('adxNoErrors')}</p> : (
        <div className="admin-list">
          <p className="small muted">{tn('adxErrReports1', 'adxErrReportsN', total)}, {tn('adxErrGroups1', 'adxErrGroupsN', rows.length)}</p>
          {rows.map((g) => {
            const last = g.items[0]
            return (
              <button type="button" className="card admin-item adx-tap" key={g.message} onClick={() => setOpen(g)}>
                <div className="admin-item-top">
                  <b className="adx-err-msg">{g.message}</b>
                  <span className="admin-tag bad">{g.count}×</span>
                </div>
                <div className="small muted">
                  {t('adxLastSeen', { d: dt(g.last_seen) })} · {g.sources.map((s) => (SRC_KEY[s] ? t(SRC_KEY[s]) : s)).join(', ')}
                  {last?.route ? ` · ${last.route}` : ''}{last?.version ? ` · v${last.version}` : ''}
                </div>
              </button>
            )
          })}
        </div>
      )}
      {open && (
        <Sheet title={t('adxErrDetail')} onClose={() => setOpen(null)}>
          <p className="small adx-mono-wrap"><b>{open.message}</b></p>
          <p className="small muted">{t('adxErrSeen', { n: open.count, a: dt(open.first_seen), b: dt(open.last_seen) })}</p>
          {open.items.map((it, i) => (
            <div className="adm-notif-item" key={i}>
              <div className="small"><b>{dt(it.at)}</b> · {SRC_KEY[it.source] ? t(SRC_KEY[it.source]) : it.source}</div>
              <dl className="admin-facts adx-facts">
                <dt>{t('adxRoute')}</dt><dd>{it.route || '—'}</dd>
                <dt>{t('adxVersion')}</dt><dd>{it.version || '—'}</dd>
                <dt>{t('adxDevice')}</dt><dd title={it.ua || ''}>{shortUa(it.ua)}</dd>
              </dl>
              {it.ua && <details className="small"><summary>{t('adxFullUa')}</summary><code className="adx-mono-wrap">{it.ua}</code></details>}
              {it.stack && <details className="small" open={i === 0}><summary>{t('adxStack')}</summary><pre className="adx-pre">{it.stack}</pre></details>}
            </div>
          ))}
        </Sheet>
      )}
    </>
  )
}

/* ---------------- Growth graphs + CSV export ---------------- */

type Day = { day: string; shops: number; orders: number; pages: number; payments: number; amount: number; upgrades: number }

function BarChart({ data, pick, label, money, lang }: { data: Day[]; pick: (d: Day) => number; label: string; money?: boolean; lang: string }) {
  const { t } = useI18n()
  const [sel, setSel] = useState<number | null>(null)
  const vals = data.map(pick)
  const max = Math.max(1, ...vals)
  const total = vals.reduce((a, b) => a + b, 0)
  const n = vals.length
  const W = n * 10
  const H = 60
  const fmt = (v: number) => (money ? rupees(v) : v.toLocaleString('en-IN'))
  const dayText = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' })
  const i = sel ?? n - 1
  return (
    <div className="card adx-chart">
      <div className="adx-chart-top">
        <span className="small stat-label">{label}</span>
        <b>{fmt(total)}</b>
      </div>
      <div className="small muted adx-chart-sel">{n ? `${dayText(data[i].day)}: ${fmt(vals[i])}` : ''}</div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="adx-svg" role="img" aria-label={`${label}: ${fmt(total)}`}
        onMouseLeave={() => setSel(null)}>
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} className="adx-axis" />
        {vals.map((v, k) => {
          const h = v ? Math.max(1.5, (v / max) * (H - 4)) : 0
          return (
            <g key={k} onMouseEnter={() => setSel(k)} onClick={() => setSel(k)}>
              <rect x={k * 10} y="0" width="10" height={H} fill="transparent" />
              <rect x={k * 10 + 1.5} y={H - h} width="7" height={h} rx="1.5" className={`adx-bar${k === i ? ' on' : ''}`} />
            </g>
          )
        })}
      </svg>
      <div className="small muted adx-chart-axis"><span>{n ? dayText(data[0].day) : ''}</span><span>{t('adxMax', { n: fmt(max) })}</span><span>{n ? dayText(data[n - 1].day) : ''}</span></div>
    </div>
  )
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  // Formula guard (= + - @, and tab / CR which spreadsheets also treat as a formula start).
  const formula = /^[=+\-@\t\r]/.test(s)
  return /[",\n\r]/.test(s) || formula ? `"${(formula ? "'" : '') + s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n')
}

function downloadText(name: string, text: string) {
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

function ExportCard({ onMsg }: { onMsg: Msg }) {
  const { t, teRaw } = useI18n()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (kind: 'shops' | 'orders' | 'payments') => {
    setBusy(kind)
    onMsg(null)
    const { data, error } = await supabase.rpc('admin_export', { p_kind: kind, p_from: from || null, p_to: to || null })
    setBusy(null)
    if (error) { onMsg({ text: teRaw(error), error: true }); return }
    const rows = (data || []) as Record<string, unknown>[]
    if (!rows.length) { onMsg({ text: t('adxExportEmpty') }); return }
    downloadText(`printqr-${kind}-${from || 'all'}${to ? '-' + to : ''}.csv`, toCsv(rows))
    onMsg({ text: t('adxExported', { n: rows.length }) })
  }
  const label: Record<string, Key> = { shops: 'admShops', orders: 'admOrders', payments: 'admPayments' }
  return (
    <div className="card admin-settings">
      <h2 className="admin-sec">{t('adxExport')}</h2>
      <p className="small muted">{t('adxExportHint')}</p>
      <div className="grid2">
        <label className="field"><span>{t('adxFrom')}</span><input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>{t('adxTo')}</span><input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="admin-row">
        {(['shops', 'orders', 'payments'] as const).map((k) => (
          <button type="button" key={k} className="btn small soft" disabled={busy !== null} onClick={() => void run(k)}>
            <Icon name="download" size={16} /> {busy === k ? '…' : t(label[k])}
          </button>
        ))}
      </div>
    </div>
  )
}

export function AdminGrowth({ onMsg }: { onMsg: Msg }) {
  const { t, teRaw, lang } = useI18n()
  const [rows, setRows] = useState<Day[] | null>(null)
  useEffect(() => {
    supabase.rpc('admin_growth', { p_days: 30 }).then(({ data, error }) => {
      if (error) { onMsg({ text: teRaw(error), error: true }); setRows([]); return }
      setRows((data || []) as Day[])
    })
  }, [onMsg, teRaw])
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxGrowth')}</h2>
      <p className="small muted">{t('adxGrowthHint')}</p>
      {!rows ? <SkelStats n={4} /> : rows.length === 0 ? <p className="muted">{t('admNothing')}</p> : (
        <div className="adx-charts">
          <BarChart data={rows} pick={(d) => d.shops} label={t('adxNewShops')} lang={lang} />
          <BarChart data={rows} pick={(d) => d.orders} label={t('admOrders')} lang={lang} />
          <BarChart data={rows} pick={(d) => Number(d.pages)} label={t('adxPages')} lang={lang} />
          <BarChart data={rows} pick={(d) => d.upgrades} label={t('adxUpgrades')} lang={lang} />
          <BarChart data={rows} pick={(d) => d.payments} label={t('adxPaymentsN')} lang={lang} />
          <BarChart data={rows} pick={(d) => Number(d.amount)} label={t('adxIncome')} money lang={lang} />
        </div>
      )}
      <ExportCard onMsg={onMsg} />
    </>
  )
}

/* ---------------- Support inbox ---------------- */

type Ticket = { id: number; shop_id: string; shop_name: string; slug: string; owner_email: string | null; phone: string | null
  topic: string; message: string; app: string | null; status: string; reply: string | null; replied_at: string | null; created_at: string }
export const TOPIC_KEY: Record<string, Key> = { problem: 'supTopicProblem', feedback: 'supTopicFeedback', billing: 'supTopicBilling', other: 'supTopicOther' }

export function AdminSupport({ onMsg, onView }: { onMsg: Msg; onView: (shopId: string) => void }) {
  const { t, teRaw } = useI18n()
  const dt = useDT()
  const [filter, setFilter] = useState<'open' | 'solved' | 'all'>('open')
  const [rows, setRows] = useState<Ticket[] | null>(null)
  const [draft, setDraft] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)
  const load = useCallback(async (f: string) => {
    const { data, error } = await supabase.rpc('admin_support', { p_status: f, p_limit: 200 })
    if (error) { onMsg({ text: teRaw(error), error: true }); setRows([]); return }
    setRows((data || []) as Ticket[])
  }, [onMsg, teRaw])
  useEffect(() => { setRows(null); void load(filter) }, [filter, load])
  const act = async (r: Ticket, status: 'open' | 'solved' | null) => {
    const reply = (draft[r.id] || '').trim()
    if (!reply && !status) return
    setBusy(r.id)
    onMsg(null)
    const { error } = await supabase.rpc('admin_support_reply', { p_id: r.id, p_reply: reply || null, p_status: status })
    setBusy(null)
    if (error) { onMsg({ text: teRaw(error), error: true }); return }
    setDraft((m) => ({ ...m, [r.id]: '' }))
    onMsg({ text: reply ? t('adxReplied') : t('admDone') })
    void load(filter)
  }
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxSupport')}</h2>
      <p className="small muted">{t('adxSupportHint')}</p>
      <div className="seg" role="group" aria-label={t('adxSupport')}>
        {(['open', 'solved', 'all'] as const).map((f) => (
          <button type="button" key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === 'open' ? t('adxOpen') : f === 'solved' ? t('adxSolved') : t('admFilterAll')}
          </button>
        ))}
      </div>
      {/* QA #14: each filter says plainly when it has nothing */}
      {!rows ? <SkelList /> : rows.length === 0 ? <div className="card adm-empty" role="status"><p className="muted">{filter === 'open' ? t('adxNoOpenTickets') : filter === 'solved' ? t('adxNoSolvedTickets') : t('adxNoTickets')}</p></div> : (
        <div className="admin-list">
          {rows.map((r) => (
            <div className={`card admin-item${r.status === 'solved' ? ' is-done' : ''}`} key={r.id}>
              <div className="admin-item-top">
                <b className="admin-ellipsis">{r.shop_name}</b>
                <span className="admin-tags">
                  <span className="admin-tag">{t(TOPIC_KEY[r.topic] || 'supTopicOther')}</span>
                  <span className={`admin-tag${r.status === 'open' ? ' bad' : ''}`}>{r.status === 'open' ? t('adxOpen') : t('adxSolved')}</span>
                </span>
              </div>
              <div className="small muted admin-ellipsis">{dt(r.created_at)} · {r.owner_email || '—'}{r.phone ? ` · ${r.phone}` : ''}{r.app ? ` · ${r.app}` : ''}</div>
              <p className="small admin-quote">{r.message}</p>
              {r.reply && <p className="small admin-quote adx-reply"><b>{t('adxYourReply')}</b> {r.reply} <span className="muted">· {dt(r.replied_at)}</span></p>}
              <textarea className="adx-ta" rows={2} maxLength={2000} value={draft[r.id] || ''} placeholder={t('adxReplyPh')} disabled={busy === r.id}
                onChange={(e) => setDraft((m) => ({ ...m, [r.id]: e.target.value }))} aria-label={t('adxReplyPh')} />
              <div className="admin-row">
                <button type="button" className="btn small" disabled={busy === r.id || !(draft[r.id] || '').trim()} onClick={() => void act(r, null)}>{t('adxSendReply')}</button>
                {r.status === 'open'
                  ? <button type="button" className="btn small soft" disabled={busy === r.id} onClick={() => void act(r, 'solved')}>{(draft[r.id] || '').trim() ? t('adxReplySolve') : t('adxMarkSolved')}</button>
                  : <button type="button" className="btn small soft" disabled={busy === r.id} onClick={() => void act(r, 'open')}>{t('adxReopen')}</button>}
                <button type="button" className="btn small soft" onClick={() => onView(r.shop_id)}>{t('adxViewShop')}</button>
                <a className="btn small soft" href={routeHref(`/s/${r.slug}`)} target="_blank" rel="noreferrer">/s/{r.slug}</a>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/* ---------------- Coupons ---------------- */

type Coupon = { code: string; kind: 'days' | 'percent'; days: number | null; tier: string; percent: number | null; mode: 'auto' | 'offer' | null
  offer_id: string | null; tiers: string[] | null; periods: string[] | null; expires_at: string | null; max_uses: number | null; uses: number
  pending?: number; active: boolean; note: string | null; created_at: string }

type CouponForm = { kind: 'days' | 'percent'; code: string; days: string; tier: string; percent: string; tiers: string[]; periods: string[]
  mode: 'auto' | 'offer'; offer: string; expires: string; max: string; note: string; active: boolean; editing: boolean }
const EMPTY_COUPON: CouponForm = { kind: 'days', code: '', days: '30', tier: 'pro', percent: '20', tiers: ['pro', 'plus'], periods: ['monthly', 'yearly'],
  mode: 'auto', offer: '', expires: '', max: '', note: '', active: true, editing: false }

/** yyyy-mm-dd of an expiry in India time (for the date box). */
function istDay(iso: string | null): string {
  if (!iso) return ''
  return new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10)
}

export function AdminCoupons({ onMsg }: { onMsg: Msg }) {
  const { t, teRaw, lang } = useI18n()
  const [rows, setRows] = useState<Coupon[] | null>(null)
  const [f, setF] = useState<CouponForm>(EMPTY_COUPON)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_coupons')
    if (error) { onMsg({ text: teRaw(error), error: true }); setRows([]); return }
    setRows((data || []) as Coupon[])
  }, [onMsg, teRaw])
  useEffect(() => { void load() }, [load])

  /** Saves one code (create, edit or on / off). Days codes: v39 admin_coupon_save. % codes: v40 admin_coupon_save_percent. */
  const save = async (c: Coupon) => {
    setBusy(true)
    onMsg(null)
    const { error } = c.kind === 'percent'
      ? await supabase.rpc('admin_coupon_save_percent', {
          p_code: c.code, p_percent: c.percent, p_tiers: c.tiers, p_periods: c.periods, p_mode: c.mode || 'auto', p_offer_id: c.offer_id,
          p_expires_at: c.expires_at, p_max_uses: c.max_uses, p_active: c.active, p_note: c.note
        })
      : await supabase.rpc('admin_coupon_save', {
          p_code: c.code, p_days: c.days, p_tier: c.tier, p_expires_at: c.expires_at, p_max_uses: c.max_uses, p_active: c.active, p_note: c.note
        })
    setBusy(false)
    if (error) { onMsg({ text: teRaw(error), error: true }); return false }
    onMsg({ text: t('saved') })
    void load()
    return true
  }
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const pct = Math.floor(Number(f.percent))
  const offerOk = /^offer_[A-Za-z0-9]{6,40}$/.test(f.offer.trim())
  const formOk = f.kind === 'days'
    ? Number(f.days) >= 1 && Number(f.days) <= 366
    : f.tiers.length > 0 && f.periods.length > 0 && (f.mode === 'offer' ? offerOk && (!f.percent || (pct >= 1 && pct <= 90)) : pct >= 1 && pct <= 90)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const code = f.code.trim().toUpperCase()
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) { onMsg({ text: t('adxCodeBad'), error: true }); return }
    if (!formOk) return
    // End of the chosen day, India time
    const exp = f.expires ? new Date(`${f.expires}T23:59:59+05:30`).toISOString() : null
    const max = f.max ? Math.floor(Number(f.max)) : null
    const note = f.note.trim() || null
    const ok = f.kind === 'days'
      ? await save({ code, kind: 'days', days: Math.floor(Number(f.days)), tier: f.tier, percent: null, mode: null, offer_id: null, tiers: null, periods: null,
          expires_at: exp, max_uses: max, uses: 0, active: f.active, note, created_at: '' })
      : await save({ code, kind: 'percent', days: null, tier: f.tiers[0], percent: f.mode === 'offer' && !f.percent ? null : pct, mode: f.mode,
          offer_id: f.mode === 'offer' ? f.offer.trim() : null, tiers: f.tiers, periods: f.periods, expires_at: exp, max_uses: max, uses: 0,
          active: f.active, note, created_at: '' })
    if (ok) setF({ ...EMPTY_COUPON, kind: f.kind })
  }
  const edit = (c: Coupon) => {
    setF({
      kind: c.kind, code: c.code, days: String(c.days ?? 30), tier: c.tier || 'pro', percent: c.percent ? String(c.percent) : '',
      tiers: c.tiers || ['pro', 'plus'], periods: c.periods || ['monthly', 'yearly'], mode: c.mode || 'auto', offer: c.offer_id || '',
      expires: istDay(c.expires_at), max: c.max_uses ? String(c.max_uses) : '', note: c.note || '', active: c.active, editing: true
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const expired = (c: Coupon) => !!c.expires_at && new Date(c.expires_at).getTime() < Date.now()
  const tierName = (x: string) => (x === 'plus' ? t('admTagPlus') : t('admTagPro'))
  const perName = (x: string) => (x === 'yearly' ? t('planYearly') : t('planMonthly'))
  const pctLabel = (c: Coupon) => (c.percent ? t('cpPctOff', { n: c.percent }) : t('cpOffer'))
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxCoupons')}</h2>
      <form className="card admin-settings" onSubmit={submit}>
        <h2 className="admin-sec">{f.editing ? t('adxEditCoupon', { code: f.code }) : t('adxNewCoupon')}</h2>
        {!f.editing && (
          <div className="seg adx-coupon-kind" role="group" aria-label={t('adxCouponKind')}>
            {(['days', 'percent'] as const).map((k) => (
              <button key={k} type="button" className={f.kind === k ? 'on' : ''} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>
                {k === 'days' ? t('adxKindDays') : t('adxKindPct')}
              </button>
            ))}
          </div>
        )}
        <p className="small muted">{f.kind === 'days' ? t('adxCouponHint') : t('adxPctHint')}</p>
        <div className="grid2">
          <label className="field"><span>{t('adxCode')}</span>
            <input required value={f.code} maxLength={30} autoCapitalize="characters" placeholder={f.kind === 'days' ? 'DIWALI30' : 'SAVE20'}
              readOnly={f.editing} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></label>
          {f.kind === 'days' ? (
            <>
              <label className="field"><span>{t('adxFreeDays')}</span>
                <input required type="number" min={1} max={366} inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></label>
              <label className="field"><span>{t('admPlan')}</span>
                <select value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })}>
                  <option value="pro">{t('admTagPro')}</option><option value="plus">{t('admTagPlus')}</option>
                </select></label>
            </>
          ) : (
            <>
              <label className="field"><span>{t('adxMode')}</span>
                <select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as 'auto' | 'offer' })}>
                  <option value="auto">{t('adxModeAuto')}</option><option value="offer">{t('adxModeOffer')}</option>
                </select></label>
              <label className="field"><span>{f.mode === 'offer' ? t('adxPercentOpt') : t('adxPercent')}</span>
                <input required={f.mode === 'auto'} type="number" min={1} max={90} inputMode="numeric" value={f.percent}
                  onChange={(e) => setF({ ...f, percent: e.target.value })} /></label>
              {f.mode === 'offer' && (
                <label className="field"><span>{t('adxOfferId')}</span>
                  <input required value={f.offer} maxLength={46} placeholder="offer_XXXXXXXXXXXXXX" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                    onChange={(e) => setF({ ...f, offer: e.target.value.trim() })} /></label>
              )}
              <fieldset className="field adx-checks"><legend>{t('admPlan')}</legend>
                {['pro', 'plus'].map((x) => (
                  <label className="admin-check" key={x}><input type="checkbox" checked={f.tiers.includes(x)} onChange={() => setF({ ...f, tiers: toggle(f.tiers, x) })} /> <span>{tierName(x)}</span></label>
                ))}
              </fieldset>
              <fieldset className="field adx-checks"><legend>{t('adxPeriods')}</legend>
                {['monthly', 'yearly'].map((x) => (
                  <label className="admin-check" key={x}><input type="checkbox" checked={f.periods.includes(x)} onChange={() => setF({ ...f, periods: toggle(f.periods, x) })} /> <span>{perName(x)}</span></label>
                ))}
              </fieldset>
            </>
          )}
          <label className="field"><span>{t('adxExpires')}</span>
            <input type="date" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })} /></label>
          <label className="field"><span>{t('adxMaxUses')}</span>
            <input type="number" min={1} inputMode="numeric" value={f.max} placeholder={t('adxNoLimit')} onChange={(e) => setF({ ...f, max: e.target.value })} /></label>
          <label className="field"><span>{t('adxNote')}</span>
            <input value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        </div>
        {f.kind === 'percent' && <p className="small muted adx-mode-note">{f.mode === 'auto' ? t('adxModeAutoNote') : t('adxModeOfferNote')}</p>}
        <label className="admin-check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> <span>{t('adxActive')}</span></label>
        <div className="admin-row">
          <button className="btn primary" disabled={busy || !formOk}>{busy ? t('pleaseWait') : f.editing ? t('save') : t('adxCreate')}</button>
          {f.editing && <button type="button" className="btn soft" disabled={busy} onClick={() => setF({ ...EMPTY_COUPON, kind: f.kind })}>{t('cancel')}</button>}
        </div>
      </form>
      {!rows ? <SkelList n={2} /> : rows.length === 0 ? <p className="muted">{t('admNothing')}</p> : (
        <div className="admin-list">
          {rows.map((c) => (
            <div className={`card admin-item${!c.active || expired(c) ? ' is-done' : ''}`} key={c.code}>
              <div className="admin-item-top">
                <b className="mono admin-ellipsis">{c.code}</b>
                <span className="admin-tags">
                  {c.kind === 'percent'
                    ? <span className="admin-tag pro">{pctLabel(c)} · {c.mode === 'offer' ? t('adxModeOfferShort') : t('adxModeAutoShort')}</span>
                    : <span className="admin-tag pro">+{c.days} {t('admDays')} {tierName(c.tier)}</span>}
                  {!c.active ? <span className="admin-tag">{t('adxOff')}</span> : expired(c) ? <span className="admin-tag bad">{t('adxExpired')}</span> : null}
                </span>
              </div>
              {c.kind === 'percent' && (
                <div className="small">
                  {(c.tiers || []).map(tierName).join(' / ')} · {(c.periods || []).map(perName).join(' / ')}
                  {c.mode === 'offer' && c.offer_id ? <> · <span className="mono admin-ellipsis">{c.offer_id}</span></> : null}
                </div>
              )}
              <div className="small muted">
                {t('adxUses', { n: c.uses, m: c.max_uses ?? '∞' })}{c.pending ? ` · ${t('adxPending', { n: c.pending })}` : ''} · {c.expires_at ? t('admUntil', { date: fmtDate(c.expires_at, lang) }) : t('adxNoExpiry')}{c.note ? ` · ${c.note}` : ''}
              </div>
              <div className="admin-row">
                <button type="button" className="btn small soft" disabled={busy} onClick={() => edit(c)}>{t('adxEdit')}</button>
                <button type="button" className="btn small soft" disabled={busy} onClick={() => void save({ ...c, active: !c.active })}>
                  {c.active ? t('adxTurnOff') : t('adxTurnOn')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/* ---------------- Reach: expiring plans, inactive shops, targeted push ---------------- */

type Expiring = { id: string; name: string; slug: string; owner_email: string | null; phone: string | null; plan: string; plan_expires_at: string; paid: boolean; subscription_status: string | null; last_reminded: string | null }
type Inactive = { id: string; name: string; slug: string; owner_email: string | null; phone: string | null; created_at: string; is_pro: boolean; orders_total: number; last_order_at: string | null; last_nudged: string | null }

function PushCompose({ onMsg }: { onMsg: Msg }) {
  const { t, teRaw } = useI18n()
  const [seg, setSeg] = useState<'all' | 'pro' | 'free' | 'city'>('all')
  const [city, setCity] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [inApp, setInApp] = useState(true)
  const [count, setCount] = useState<{ shops: number; devices: number } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setCount(null)
    if (seg === 'city' && city.trim().length < 2) return
    const h = window.setTimeout(() => {
      supabase.rpc('admin_segment_count', { p_segment: seg, p_city: seg === 'city' ? city.trim() : null })
        .then(({ data, error }) => { if (!error) setCount(data as { shops: number; devices: number }) })
    }, 350)
    return () => window.clearTimeout(h)
  }, [seg, city])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!await askConfirm(t('adxPushAsk', { n: count?.shops ?? 0 }), { danger: false, icon: 'bell' })) return
    setBusy(true)
    onMsg(null)
    try {
      const r = await callFn<{ shops: number; devices: number; sent: number; push_ready: boolean }>('admin-action',
        { action: 'push_send', segment: seg, city: seg === 'city' ? city.trim() : undefined, title: title.trim(), body: body.trim(), in_app: inApp })
      onMsg({ text: r.push_ready ? t('adxPushSent', { s: r.shops, d: r.sent }) : t('adxPushNoFcm', { s: r.shops }) })
      setTitle('')
      setBody('')
    } catch (err) {
      onMsg({ text: teRaw(err), error: true })
    } finally {
      setBusy(false)
    }
  }
  const segKey: Record<string, Key> = { all: 'adxSegAll', pro: 'adxSegPro', free: 'adxSegFree', city: 'adxSegCity' }
  return (
    <form className="card admin-settings" onSubmit={send}>
      <h2 className="admin-sec">{t('adxPush')}</h2>
      <p className="small muted">{t('adxPushHint')}</p>
      <div className="seg" role="group" aria-label={t('adxPushTo')}>
        {(['all', 'pro', 'free', 'city'] as const).map((s) => (
          <button type="button" key={s} className={seg === s ? 'on' : ''} aria-pressed={seg === s} onClick={() => setSeg(s)}>{t(segKey[s])}</button>
        ))}
      </div>
      {seg === 'city' && <label className="field"><span>{t('adxCity')}</span><input value={city} maxLength={60} onChange={(e) => setCity(e.target.value)} placeholder={t('adxCityPh')} /></label>}
      <label className="field"><span>{t('adxPushTitle')}</span><input required minLength={2} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="field"><span>{t('adxPushBody')}</span><textarea className="adx-ta" required minLength={2} maxLength={300} rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <label className="admin-check"><input type="checkbox" checked={inApp} onChange={(e) => setInApp(e.target.checked)} /> <span>{t('adxAlsoInApp')}</span></label>
      <p className="small muted">{count ? t('adxReach', { s: count.shops, d: count.devices }) : '…'}</p>
      <button className="btn primary" disabled={busy || !count?.shops || title.trim().length < 2 || body.trim().length < 2}>{busy ? t('pleaseWait') : t('adxSend')}</button>
    </form>
  )
}

export function AdminReach({ onMsg, onView }: { onMsg: Msg; onView: (shopId: string) => void }) {
  const { t, teRaw, lang } = useI18n()
  const dt = useDT()
  const [exp, setExp] = useState<Expiring[] | null>(null)
  const [ina, setIna] = useState<Inactive[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([supabase.rpc('admin_expiring', { p_days: 7 }), supabase.rpc('admin_inactive', { p_days: 14, p_limit: 100 })])
    if (a.error || b.error) onMsg({ text: teRaw(a.error || b.error), error: true })
    setExp((a.data || []) as Expiring[])
    setIna((b.data || []) as Inactive[])
  }, [onMsg, teRaw])
  useEffect(() => { void load() }, [load])
  const notify = async (id: string, kind: 'expiring' | 'nudge') => {
    setBusy(id + kind)
    onMsg(null)
    try {
      const r = await callFn<{ devices: number; sent: number; push_ready: boolean }>('admin-action', { action: 'notify_shop', shop_id: id, kind })
      onMsg({ text: r.sent ? t('adxNotified', { n: r.sent }) : t('adxNotifiedApp') })
      void load()
    } catch (e) {
      onMsg({ text: teRaw(e), error: true })
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxReachTab')}</h2>
      <h2 className="admin-sec">{t('adxExpiring')}{exp ? ` (${exp.length})` : ''}</h2>
      <p className="small muted">{t('adxExpiringHint')}</p>
      {!exp ? <SkelList n={2} /> : exp.length === 0 ? <p className="muted">{t('admNothing')}</p> : (
        <div className="admin-list">
          {exp.map((s) => (
            <div className="card admin-item" key={s.id}>
              <div className="admin-item-top">
                <b className="admin-ellipsis">{s.name}</b>
                <span className="admin-tags">
                  <span className="admin-tag pro">{s.plan === 'plus' ? t('admTagPlus') : t('admTagPro')}</span>
                  {s.paid && s.subscription_status === 'active' && <span className="admin-tag">{t('adxAutoRenew')}</span>}
                </span>
              </div>
              <div className="small muted admin-ellipsis">{t('admUntil', { date: fmtDate(s.plan_expires_at, lang) })} · {s.owner_email || '—'}{s.phone ? ` · ${s.phone}` : ''}</div>
              {s.last_reminded && <div className="small muted">{t('adxLastReminded', { d: dt(s.last_reminded) })}</div>}
              <div className="admin-row">
                <button type="button" className="btn small" disabled={busy !== null} onClick={() => void notify(s.id, 'expiring')}>{busy === s.id + 'expiring' ? '…' : t('adxRemind')}</button>
                <button type="button" className="btn small soft" onClick={() => onView(s.id)}>{t('adxViewShop')}</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="admin-sec">{t('adxInactive')}{ina ? ` (${ina.length})` : ''}</h2>
      <p className="small muted">{t('adxInactiveHint')}</p>
      {!ina ? <SkelList n={2} /> : ina.length === 0 ? <p className="muted">{t('admNothing')}</p> : (
        <div className="admin-list">
          {ina.map((s) => (
            <div className="card admin-item" key={s.id}>
              <div className="admin-item-top">
                <b className="admin-ellipsis">{s.name}</b>
                <span className="admin-tags">{s.is_pro ? <span className="admin-tag pro">{t('admTagPro')}</span> : <span className="admin-tag">{t('admTagFree')}</span>}</span>
              </div>
              <div className="small muted admin-ellipsis">
                {s.last_order_at ? t('adxLastOrder', { d: fmtDate(s.last_order_at, lang), n: s.orders_total }) : t('adxNoOrders', { d: fmtDate(s.created_at, lang) })} · {s.owner_email || '—'}
              </div>
              {s.last_nudged && <div className="small muted">{t('adxLastNudged', { d: dt(s.last_nudged) })}</div>}
              <div className="admin-row">
                <button type="button" className="btn small" disabled={busy !== null} onClick={() => void notify(s.id, 'nudge')}>{busy === s.id + 'nudge' ? '…' : t('adxNudge')}</button>
                <button type="button" className="btn small soft" onClick={() => onView(s.id)}>{t('adxViewShop')}</button>
              </div>
            </div>
          ))}
        </div>
      )}

      <PushCompose onMsg={onMsg} />
    </>
  )
}

/* ---------------- View as shop (read-only) ---------------- */

type ShopView = {
  shop: { id: string; name: string; slug: string; address: string | null; phone: string | null; upi: boolean; is_open: boolean
    rates: Record<string, number>; auto_delete_hours: number; paper_sheets: number | null; brand_color: string | null; logo: boolean
    plan: string; is_pro: boolean; plan_period: string | null; plan_expires_at: string | null; subscription_status: string | null
    blocked: boolean; blocked_reason: string | null; created_at: string }
  owner_email: string | null
  counters: string[]; staff: number
  orders: { token: number; status: string; total: number; counter: string | null; created_at: string; files_deleted: boolean; files: number; pages: number }[]
  tickets: { id: number; status: string; message: string; created_at: string }[]
  payments: { amount: number; tier: string; period: string | null; paid_at: string }[] | null
}

const RATE_KEY: Record<string, Key> = { bw_single: 'adxRateBw', bw_double: 'adxRateBwD', color_single: 'adxRateColor', color_double: 'adxRateColorD', passport_sheet: 'adxRatePassport' }

export function AdminShopView({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const { t, teRaw, lang } = useI18n()
  const dt = useDT()
  const [v, setV] = useState<ShopView | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    supabase.rpc('admin_shop_view', { p_shop: shopId }).then(({ data, error }) => {
      if (error) setErr(teRaw(error))
      else setV(data as ShopView)
    })
  }, [shopId, teRaw])
  const rates = useMemo(() => Object.entries(v?.shop.rates || {}).filter(([k]) => RATE_KEY[k]), [v])
  return (
    <Sheet title={v ? t('adxViewTitle', { name: v.shop.name }) : t('adxViewShop')} onClose={onClose}>
      <p className="small adx-ro"><Icon name="lock" size={14} className="ico-inl" /> {t('adxReadOnly')}</p>
      {err && <p className="notice error">{err}</p>}
      {!v && !err && <SkelList n={2} />}
      {v && (
        <>
          <dl className="admin-facts adx-facts">
            <dt>{t('admLink')}</dt><dd><a href={routeHref(`/s/${v.shop.slug}`)} target="_blank" rel="noreferrer">/s/{v.shop.slug}</a></dd>
            <dt>{t('adxOwner')}</dt><dd>{v.owner_email || '—'}</dd>
            <dt>{t('admPhone')}</dt><dd>{v.shop.phone || '—'}</dd>
            <dt>{t('adxAddress')}</dt><dd>{v.shop.address || '—'}</dd>
            <dt>{t('admPlan')}</dt><dd>{v.shop.is_pro ? `${v.shop.plan === 'plus' ? t('admTagPlus') : t('admTagPro')} · ${t('admUntil', { date: fmtDate(v.shop.plan_expires_at, lang) })}` : t('admTagFree')}{v.shop.subscription_status ? ` · ${v.shop.subscription_status}` : ''}</dd>
            <dt>{t('admOpenNow')}</dt><dd>{v.shop.is_open ? t('admYes') : t('admNo')}</dd>
            <dt>{t('adxUpi')}</dt><dd>{v.shop.upi ? t('admYes') : t('admNo')}</dd>
            <dt>{t('adxKeepFiles')}</dt><dd>{v.shop.auto_delete_hours} h</dd>
            <dt>{t('adxPaper')}</dt><dd>{v.shop.paper_sheets ?? '—'}</dd>
            <dt>{t('admCounters')}</dt><dd>{v.counters.length ? v.counters.join(', ') : '—'}</dd>
            <dt>{t('adxStaff')}</dt><dd>{v.staff}</dd>
            <dt>{t('admJoined')}</dt><dd>{fmtDate(v.shop.created_at, lang)}</dd>
            {v.shop.blocked && <><dt>{t('admReason')}</dt><dd>{v.shop.blocked_reason || '—'}</dd></>}
          </dl>
          {rates.length > 0 && (
            <div className="adm-notif-item">
              <b className="small">{t('adxRates')}</b>
              <div className="small">{rates.map(([k, r]) => `${t(RATE_KEY[k])}: ${rupees(Number(r))}`).join(' · ')}</div>
            </div>
          )}
          <div className="adm-notif-item">
            <b className="small">{t('adxRecentOrders', { n: v.orders.length })}</b>
            {v.orders.length === 0 ? <span className="small muted">{t('admNothing')}</span> : (
              <div className="adx-table-wrap">
                <table className="adx-table small">
                  <thead><tr><th>#</th><th>{t('adxWhen')}</th><th>{t('adxStatus')}</th><th>{t('adxPagesShort')}</th><th>{t('adxTotal')}</th></tr></thead>
                  <tbody>
                    {v.orders.map((o) => (
                      <tr key={o.token + o.created_at}><td>{o.token}</td><td>{dt(o.created_at)}</td><td>{o.status}</td><td>{o.pages}</td><td>{rupees(Number(o.total))}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {v.tickets.length > 0 && (
            <div className="adm-notif-item">
              <b className="small">{t('adxSupport')}</b>
              {v.tickets.map((x) => <div className="small" key={x.id}>{dt(x.created_at)} · {x.status === 'open' ? t('adxOpen') : t('adxSolved')} · {x.message}</div>)}
            </div>
          )}
          {v.payments && (
            <div className="adm-notif-item">
              <b className="small">{t('admPayments')}</b>
              {v.payments.length === 0 ? <span className="small muted">{t('admNothing')}</span>
                : v.payments.map((p, i) => <div className="small" key={i}>{fmtDate(p.paid_at, lang)} · {rupees(p.amount / 100)} · {p.tier} {p.period || ''}</div>)}
            </div>
          )}
        </>
      )}
    </Sheet>
  )
}

/* ---------------- Admin roles (Users tab, owner only) ---------------- */

type AdminRow = { user_id: string; email: string | null; role: string; created_at: string; is_me: boolean }

export function AdminRoles({ onMsg }: { onMsg: Msg }) {
  const { t, teRaw } = useI18n()
  const [rows, setRows] = useState<AdminRow[] | null>(null)
  const [rem, setRem] = useState<AdminRow | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_list')
    if (error) { setRows([]); return } // before v39 SQL: section stays empty
    setRows((data || []) as AdminRow[])
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const on = () => { void load() }
    window.addEventListener('pq-admins-changed', on)
    return () => window.removeEventListener('pq-admins-changed', on)
  }, [load])
  // v48: the Owner switches others between Admin and Support; the Owner row itself is fixed.
  const change = async (a: AdminRow, role: string) => {
    setBusy(a.user_id)
    onMsg(null)
    const { error } = await supabase.rpc('admin_set_role', { p_user: a.user_id, p_role: role })
    setBusy(null)
    if (error) { onMsg({ text: /owner fixed/.test(error.message) ? t('adxLastOwner') : teRaw(error), error: true }); return }
    onMsg({ text: t('saved') })
    void load()
  }
  if (!rows || rows.length === 0) return null
  return (
    <>
      <h2 className="admin-sec">{t('adxAdmins')}</h2>
      <p className="small muted">{t('adxRolesHint')}</p>
      <div className="card admin-log">
        {rows.map((a) => (
          <div className="admin-log-row small adx-role-row" key={a.user_id}>
            <span className="admin-ellipsis" title={a.email || a.user_id}>{a.email || a.user_id.slice(0, 8)}{a.is_me ? ` (${t('adxYou')})` : ''}</span>
            {/* v47/v48: one Owner (the app owner) whose role never changes; others are Admin or Support. */}
            {a.role === 'owner'
              ? <span className="pro-badge adx-role-badge">{t('adxRoleOwner')}</span>
              : <select value={a.role} disabled={busy === a.user_id} onChange={(e) => void change(a, e.target.value)} aria-label={t('adxRole')}>
                  <option value="admin">{t('adxRoleAdmin')}</option>
                  <option value="support">{t('adxRoleSupport')}</option>
                </select>}
            {!a.is_me && a.role !== 'owner' && (
              <button type="button" className="btn small danger-outline" disabled={busy === a.user_id} onClick={() => setRem(a)}>{t('adxRemoveAdmin')}</button>
            )}
          </div>
        ))}
      </div>
      {rem && (
        <CodeDialog action="remove_admin" user={rem} danger ask={t('adxRemoveAsk', { email: rem.email || rem.user_id.slice(0, 8) })}
          body={t('adxRemoveBody')} ok={t('adxRemoveAdmin')} onClose={() => setRem(null)}
          onDone={() => { onMsg({ text: t('adxRemoveDone', { email: rem.email || '' }) }); setRem(null); void load(); window.dispatchEvent(new Event('pq-admins-changed')) }} />
      )}
    </>
  )
}

/* ============ v53: App versions ============
   Every Android / Windows app device seen lately, newest first, compared with the latest release on
   rahulyadavoxo/printqr-releases. Apps from before v53 don't report, so they come from the login
   session instead: Windows still shows its version, old Android apps show as "Old app". */
type AppRow = {
  owner_id: string; shop_id: string | null; shop: string | null; email: string | null; phone: string | null
  platform: 'android' | 'windows'; version: string | null; last_seen: string; source: 'app' | 'session'
}
const RELEASES_API = 'https://api.github.com/repos/rahulyadavoxo/printqr-releases/releases/latest'
function verCmp(a: string, b: string): number {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d }
  return 0
}

export function AdminApps({ onMsg }: { onMsg: Msg }) {
  const { t, tn, teRaw } = useI18n()
  const dt = useDT()
  const [rows, setRows] = useState<AppRow[] | null>(null)
  const [latest, setLatest] = useState<string | null>(null)
  const [show, setShow] = useState<'old' | 'all'>('old')
  const [plat, setPlat] = useState<'' | 'android' | 'windows'>('')
  useEffect(() => {
    supabase.rpc('admin_app_versions', { p_days: 60 }).then(({ data, error }) => {
      if (error) { onMsg({ text: teRaw(error), error: true }); setRows([]); return }
      setRows((data || []) as AppRow[])
    })
    fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tag_name?: string } | null) => {
        const v = (j?.tag_name || '').match(/(\d+\.\d+\.\d+)/)?.[1]
        if (v) setLatest(v)
      })
      .catch(() => { /* latest unknown: rows still show */ })
  }, [onMsg, teRaw])
  const isOld = (r: AppRow) => !r.version || (latest ? verCmp(r.version, latest) < 0 : false)
  const list = useMemo(() => (rows || [])
    .filter((r) => !plat || r.platform === plat)
    .filter((r) => show === 'all' || isOld(r)), [rows, plat, show, latest]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = rows || []
  const oldN = all.filter(isOld).length
  return (
    <>
      <h2 className="admin-sec adm-tab-h">{t('adxApps')}</h2>
      <p className="small muted">{latest ? t('adxAppsLatest', { v: latest }) : t('adxAppsLatestNa')} {t('adxAppsHint')}</p>
      {rows && (
        <p className="small"><b>{tn('adxAppsOld1', 'adxAppsOldN', oldN)}</b> · {tn('adxAppsDev1', 'adxAppsDevN', all.length)}</p>
      )}
      <div className="seg" role="group" aria-label={t('adxApps')}>
        {(['old', 'all'] as const).map((k) => (
          <button type="button" key={k} className={show === k ? 'on' : ''} aria-pressed={show === k} onClick={() => setShow(k)}>
            {k === 'old' ? t('adxAppsShowOld') : t('adxAppsShowAll')}
          </button>
        ))}
      </div>
      <div className="seg" role="group" aria-label={t('adxAppsPlatform')}>
        {(['', 'android', 'windows'] as const).map((k) => (
          <button type="button" key={k || 'any'} className={plat === k ? 'on' : ''} aria-pressed={plat === k} onClick={() => setPlat(k)}>
            {k === '' ? t('adxAppsAny') : k === 'android' ? 'Android' : 'Windows'}
          </button>
        ))}
      </div>
      {!rows ? <SkelList /> : list.length === 0 ? <p className="muted">{show === 'old' ? t('adxAppsNoneOld') : t('adxAppsNone')}</p> : (
        <div className="admin-list">
          {list.map((r, i) => {
            const old = isOld(r)
            return (
              <div className="card admin-item" key={r.owner_id + r.platform + (r.version || '') + i}>
                <div className="admin-item-top">
                  <b className="admin-ellipsis">{r.shop || r.email || r.phone || t('adxAppsNoShop')}</b>
                  <span className={'admin-tag' + (old ? ' bad' : ' pro')}>
                    {r.version ? 'v' + r.version : t('adxAppsOldApp')}
                  </span>
                </div>
                <div className="small muted">
                  {r.platform === 'android' ? 'Android' : 'Windows'} · {t('adxLastSeen', { d: dt(r.last_seen) })}
                  {r.shop && (r.email || r.phone) ? ` · ${r.email || r.phone}` : ''}
                  {old ? ` · ${t('adxAppsNeedsUpdate')}` : ''}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
