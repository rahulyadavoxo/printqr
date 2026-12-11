import { FormEvent, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { clearResetAsked, confirmResetEmail, recoverySessionReady, resetNeedsEmail } from '../lib/recovery'
import { useI18n } from '../lib/i18n'
import { LogoMark, TopBar } from '../components/TopBar'
import { ResetSkelBody } from '../components/Skeletons'
import PasswordInput from '../components/PasswordInput'

export default function ResetPassword() {
  const { t, te } = useI18n()
  const nav = useNavigate()
  const [state, setState] = useState<'checking' | 'email' | 'ready' | 'invalid' | 'done'>(() => (resetNeedsEmail() ? 'email' : 'checking'))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    if (resetNeedsEmail()) return
    let stop = false
    void recoverySessionReady().then((ok) => {
      // A link from this browser for another account than the one asked for waits for the email (recovery.ts).
      if (!stop) setState(ok ? 'ready' : resetNeedsEmail() ? 'email' : 'invalid')
    })
    return () => {
      stop = true
    }
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setMsg(null)
    if (state === 'email') {
      setBusy(true)
      const ok = await confirmResetEmail(email)
      setBusy(false)
      if (ok) setState('ready')
      else setMsg(t('rpEmailWrong'))
      return
    }
    if (password !== confirm) return setMsg(t('rpMismatch'))
    setBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password })
      if (error) throw error
      clearResetAsked()
      setState('done')
      setTimeout(() => nav('/dashboard', { replace: true }), 1500)
    } catch (err) {
      setMsg(te(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <TopBar back />
      <main className="auth-wrap">
        <form className="card auth-card" onSubmit={submit}>
          <div className="auth-logo"><LogoMark size={44} /></div>
          <h1 className="auth-title">{t('rpTitle')}</h1>
          {state === 'checking' && (
            <ResetSkelBody />
          )}
          {state === 'invalid' && (
            <>
              <p className="notice error">{t('rpInvalid')}</p>
              <button type="button" className="btn primary block lg" onClick={() => nav('/login?mode=forgot', { replace: true })}>
                {t('rpRequestNew')}
              </button>
            </>
          )}
          {state === 'email' && (
            <>
              <p className="muted center">{t('rpEmailSub')}</p>
              <label className="field">
                <span>{t('email')}</span>
                <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
              {msg && <p className="notice error">{msg}</p>}
              <button className="btn primary block lg" disabled={busy}>{busy ? t('pleaseWait') : t('rpEmailGo')}</button>
            </>
          )}
          {state === 'done' && <p className="notice success">{t('rpDone')}</p>}
          {state === 'ready' && (
            <>
              <p className="muted center">{t('rpSub')}</p>
              <label className="field">
                <span>{t('rpNew')}</span>
                <PasswordInput required minLength={8} value={password} autoComplete="new-password"
                  onChange={(e) => setPassword(e.target.value)} />
                <small className="hint">{t('passwordHint')}</small>
              </label>
              <label className="field">
                <span>{t('rpConfirm')}</span>
                <PasswordInput required minLength={8} value={confirm} autoComplete="new-password"
                  onChange={(e) => setConfirm(e.target.value)} />
              </label>
              {msg && <p className="notice error">{msg}</p>}
              <button className="btn primary block lg" disabled={busy}>{busy ? t('pleaseWait') : t('rpSave')}</button>
            </>
          )}
        </form>
      </main>
    </div>
  )
}
