import { FormEvent, ReactElement, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DEFAULT_RATES, supabase } from '../lib/supabase'
import { useSession } from '../lib/useSession'
import { accountLabel } from '../lib/app'
import { useI18n } from '../lib/i18n'
import { LogoMark, TopBar } from '../components/TopBar'
import { SetupSkeleton } from '../components/Skeletons'
import { UpiScanButton } from '../components/UpiScan'

function slugify(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
}

export default function Setup() {
  const { session, loading } = useSession()
  const { t, te, lang } = useI18n()
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState('')
  const [upi, setUpi] = useState('')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)

  async function switchAccount() {
    setLeaving(true)
    // Slow net must not trap the user here: cap the server sign-out, then clear the local session anyway.
    const done = await Promise.race([
      supabase.auth.signOut().then(() => true, () => false),
      new Promise<boolean>((r) => setTimeout(() => r(false), 1500))
    ])
    if (!done) await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    nav('/login', { replace: true })
  }

  useEffect(() => {
    if (loading) return
    if (!session) {
      nav('/login', { replace: true })
      return
    }
    supabase.from('shops').select('id').eq('owner_id', session.user.id).maybeSingle().then(({ data, error }) => {
      // On a network/server error we don't know if a shop exists: let the dashboard show its retry screen.
      if (data || error) nav('/dashboard', { replace: true })
      else {
        // Staff login (v17, Plus shops): no shop to set up, go to the shop's orders.
        void Promise.resolve(supabase.rpc('my_staff_shop')).then(({ data: st, error: e2 }) => {
          if (!e2 && st) nav('/dashboard', { replace: true })
          else {
            setChecking(false)
            // Mobile-number login: the poster phone starts as that number (the owner can change it).
            const d = String(session.user.phone || '').replace(/[^\d]/g, '')
            if (d.length === 12 && d.startsWith('91')) setPhone((p) => p || d.slice(2))
            // New owner: one welcome mail from our Gmail (the server sends it only once, only after email is confirmed).
            void supabase.functions.invoke('send-welcome', { body: { lang } }).catch(() => undefined)
          }
        }, () => setChecking(false))
      }
    }, () => nav('/dashboard', { replace: true }))
  }, [session, loading, nav])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!session) return
    setBusy(true)
    setMsg(null)
    try {
      let base = slugify(name)
      if (base.length < 3) base = 'shop'
      let slug = base
      for (let i = 0; i < 5; i++) {
        const { data: ok, error } = await supabase.rpc('slug_available', { p_slug: slug })
        if (error) throw error
        if (ok) break
        slug = `${base}-${Math.random().toString(36).slice(2, 6)}`
      }
      const { error } = await supabase.from('shops').insert({
        owner_id: session.user.id,
        name: name.trim(),
        slug,
        address: address.trim() || null,
        phone: phone.trim() || null,
        upi_id: upi.trim() || null,
        rates: DEFAULT_RATES
      })
      if (error) throw error
      nav('/dashboard?tab=rates', { replace: true })
    } catch (e) {
      setMsg(te(e))
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <SetupSkeleton />
    )
  }

  return (
    <div className="auth-page su-page">
      <TopBar to={null} />
      <main className="su-wrap">
        <form className="su-card" onSubmit={submit}>
          <div className="su-steps" aria-hidden="true"><i className="on" /><i /></div>
          <p className="su-stx">{t('setupStep')}</p>
          <h1 className="su-h1">{t('setupTitle')}</h1>
          <p className="su-sub">{t('setupSub')}</p>
          <label className="field">
            <span>{t('shopName')} <b className="req">*</b></span>
            <input required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Sharma Cyber Cafe" />
          </label>
          <label className="field">
            <span>{t('address')}</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Boring Road, Patna" />
          </label>
          {/* Helper text is linked with aria-describedby (not inside the <label>), so a screen reader reads the
              field name alone and the help separately instead of one glued string. */}
          <div className="su-sec">
            <div className="field">
              <span id="setup-phone-label">{t('phone')} <em className="opt">({t('optional')})</em></span>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="98xxxxxx10"
                aria-labelledby="setup-phone-label" aria-describedby="setup-phone-hint" />
              <small className="hint" id="setup-phone-hint">{t('phoneHint')}</small>
            </div>
            <div className="field">
              <span id="setup-upi-label">{t('upiId')} <em className="opt">({t('optional')})</em></span>
              <div className="su-upi">
                <input value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="shopname@okaxis" autoCapitalize="none" spellCheck={false}
                  aria-labelledby="setup-upi-label" aria-describedby="setup-upi-hint" />
                <UpiScanButton onFound={setUpi} />
              </div>
              <small className="hint" id="setup-upi-hint">{t('upiHint')}</small>
            </div>
          </div>
          {msg && <p className="notice error" role="alert">{msg}</p>}
          <button className="su-cta" disabled={busy}>{busy ? t('creating') : t('createShop')}</button>
          {/* Way out of setup (Back would bounce Login -> Dashboard -> Setup while signed in): sign out, then Login. */}
          <p className="su-sw">
            <span>{accountLabel(session?.user)}</span>{' '}
            <button type="button" className="link" disabled={busy || leaving} onClick={switchAccount}>
              {leaving ? t('setupLeaving') : t('setupOtherAccount')}
            </button>
          </p>
        </form>
        <aside className="su-prev" aria-hidden="true">
          <div className="su-pm">
            <div className="su-pm-top"><LogoMark size={34} /></div>
            <div className="su-pm-body">
              <p className={'su-pm-name' + (name.trim() ? '' : ' su-empty')}>{name.trim() || 'Sharma Cyber Cafe'}</p>
              <p className={'su-pm-addr' + (address.trim() ? '' : ' su-empty')}>{address.trim() || 'Boring Road, Patna'}</p>
              <div className="su-pm-qr"><FakeQr /></div>
              {(phone.trim() || upi.trim()) && (
                <dl className="su-rows">
                  {phone.trim() && <div><dt>{t('phone')}</dt><dd>{phone.trim()}</dd></div>}
                  {upi.trim() && <div><dt>{t('upiId')}</dt><dd>{upi.trim()}</dd></div>}
                </dl>
              )}
            </div>
            <p className="su-foot">{t('setupPrevFoot')}</p>
          </div>
        </aside>
      </main>
    </div>
  )
}

/** Decorative QR for the live poster preview (the real QR is made after the shop exists). */
function FakeQr() {
  const eye = (x: number, y: number, ox: number, oy: number) => {
    const a = x - ox, b = y - oy
    return a < 0 || b < 0 || a > 6 || b > 6 ? false : (a === 0 || a === 6 || b === 0 || b === 6 || (a > 1 && a < 5 && b > 1 && b < 5))
  }
  const cells: ReactElement[] = []
  for (let y = 0; y < 21; y++) for (let x = 0; x < 21; x++) {
    const inEye = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)
    const on = inEye ? (eye(x, y, 0, 0) || eye(x, y, 14, 0) || eye(x, y, 0, 14)) : ((x * 7 + y * 13 + x * y) % 5 < 2)
    if (on) cells.push(<rect key={x + '-' + y} x={x} y={y} width="1" height="1" />)
  }
  return <svg viewBox="0 0 21 21" shapeRendering="crispEdges" fill="#0e1628"><rect width="21" height="21" fill="#fff" />{cells}</svg>
}
