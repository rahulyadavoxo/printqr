import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../lib/i18n'
import { upiLink, validUpiId } from '../lib/upi'

/* v52: "Pay" box on the customer upload page (Pro / Plus shops with a UPI ID).
   The customer types any amount and pays the shop's active UPI ID in their UPI app. */

function PhonePeMark() {
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="#5F259F" />
      <text x="20" y="27" textAnchor="middle" fontFamily="'Noto Sans Devanagari', 'Nirmala UI', sans-serif" fontWeight="700" fontSize="19" fill="#fff">पे</text>
    </svg>
  )
}

function PaytmMark() {
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#fff" stroke="#e3e8ef" />
      <text x="20" y="24.5" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="800" fontSize="11.5" letterSpacing="-.3">
        <tspan fill="#002E6E">pay</tspan><tspan fill="#00BAF2">tm</tspan>
      </text>
    </svg>
  )
}

function GPayMark() {
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#fff" stroke="#e3e8ef" />
      <g transform="translate(8 8) scale(.5)">
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
      </g>
    </svg>
  )
}

const MARKS = [PhonePeMark, PaytmMark, GPayMark]

/** PhonePe, Paytm and Google Pay marks on a two-sided coin that turns over every 2 seconds
    (a real 3D flip, no fade). The face turned away is swapped to the next mark while hidden. */
function FlipMarks() {
  const [k, setK] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setK((n) => n + 1), 2000)
    return () => window.clearInterval(id)
  }, [])
  const Front = MARKS[(k % 2 === 0 ? k : k + 1) % MARKS.length]
  const Back = MARKS[(k % 2 === 1 ? k : k + 1) % MARKS.length]
  return (
    <span className="pay-flip" aria-hidden="true">
      <span className="pay-coin" style={{ transform: `rotateY(${k * 180}deg)` }}>
        <span className="pay-face"><Front /></span>
        <span className="pay-face back"><Back /></span>
      </span>
    </span>
  )
}

export function PayBox({ upiId, shopName, fresh }: {
  upiId: string; shopName: string
  /** Reads the shop's active UPI ID from the server ('' = none now, null = could not check). */
  fresh?: () => Promise<string | null>
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [id, setId] = useState<string | null>(null)
  if (!validUpiId(upiId)) return null
  async function tap() {
    setOpen(true)
    if (!fresh) { setId(upiId); return }
    setId(null)
    const now = await fresh()
    setId(now === null ? upiId : now)
  }
  return (
    <>
      <button type="button" className="pay-box" onClick={() => void tap()}>
        <FlipMarks />
        <span className="pay-box-txt"><b>{t('payBtn')}</b></span>
        <span className="pay-box-go" aria-hidden="true">₹</span>
      </button>
      {open && <PayDialog upiId={id} shopName={shopName} onClose={() => setOpen(false)} />}
    </>
  )
}

const QUICK = [10, 20, 50, 100]

function PayDialog({ upiId, shopName, onClose }: { upiId: string | null; shopName: string; onClose: () => void }) {
  const { t } = useI18n()
  const [amt, setAmt] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const n = Number(amt)
  const ok = /^\d{1,6}(\.\d{1,2})?$/.test(amt) && n >= 1 && n <= 100000
  const live = !!upiId && validUpiId(upiId)
  const link = ok && live ? upiLink({ upiId: upiId!, payee: shopName, amount: n, note: `PrintQR ${shopName}` }) : null
  const shown = ok ? (Number.isInteger(n) ? String(n) : n.toFixed(2)) : ''
  return (
    <div className="pay-back" role="dialog" aria-modal="true" aria-labelledby="pay-title" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="pay-dlg">
        <h2 id="pay-title">{t('payTitle', { shop: shopName })}</h2>
        <p className="pay-to">{t('payTo')} <code>{upiId === null ? '…' : upiId || '—'}</code></p>
        <label className="pay-amt">
          <span aria-hidden="true">₹</span>
          <input ref={inputRef} inputMode="decimal" placeholder="0" aria-label={t('payAmount')} value={amt} maxLength={9}
            onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, '').replace(/^(\d*\.?\d{0,2}).*$/, '$1'))} />
        </label>
        <div className="pay-quick">
          {QUICK.map((q) => <button key={q} type="button" onClick={() => setAmt(String(q))}>₹{q}</button>)}
        </div>
        {link
          ? <a className="btn primary block lg pay-go" href={link}>{t('payNow', { a: shown })}</a>
          : <button type="button" className="btn primary block lg pay-go" disabled>{t('payNowEmpty')}</button>}
        <p className="pay-hint">{t('payHint')}</p>
        <button type="button" className="btn ghost block" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  )
}
