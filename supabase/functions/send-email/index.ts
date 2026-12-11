// Supabase Auth "Send Email" hook: every Auth email (signup confirm, password reset, magic link,
// email change, invite, reauthentication) is sent from your own Gmail through the Gmail API,
// the same way Receipto does it (server/utils/mailer.js). No SMTP, no app password.
//
// Secrets (Supabase -> Edge Functions -> Secrets), same values as Receipto's Render env:
//   GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER
//   SEND_EMAIL_HOOK_SECRET  = the secret Supabase shows when you create the hook (v1,whsec_...)
// Optional: MAIL_FROM_NAME (default "PrintQR")
// Deployed with --no-verify-jwt; every request is checked with the Standard Webhooks signature instead.

import type { MailIcon } from '../_shared/gmail.ts'
import type { MailLang } from '../_shared/gmail.ts'
import { button, codeBox, fallbackLink, hello, layout, mailLang, note, para, sendMail } from '../_shared/gmail.ts'
import { logOps } from '../_shared/ops.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''

type Hook = {
  user: { email?: string; new_email?: string; email_new?: string; user_metadata?: Record<string, unknown> }
  email_data: {
    token?: string; token_hash?: string; redirect_to?: string; email_action_type: string; site_url?: string
    token_new?: string; token_hash_new?: string
  }
}

const enc = new TextEncoder()

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

// Standard Webhooks check (what Supabase Auth hooks use).
async function verify(req: Request, body: string): Promise<void> {
  const secret = (Deno.env.get('SEND_EMAIL_HOOK_SECRET') || '').replace(/^v1,/, '').replace(/^whsec_/, '')
  if (!secret) throw new Error('SEND_EMAIL_HOOK_SECRET is not set')
  const id = req.headers.get('webhook-id') || ''
  const ts = req.headers.get('webhook-timestamp') || ''
  const sigs = req.headers.get('webhook-signature') || ''
  if (!id || !ts || !sigs) throw new Error('missing signature headers')
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) throw new Error('old timestamp')
  const key = await crypto.subtle.importKey('raw', b64ToBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = bytesToB64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${id}.${ts}.${body}`))))
  const ok = sigs.split(' ').some((p) => {
    const v = p.split(',')[1] || ''
    if (v.length !== mac.length) return false
    let d = 0
    for (let i = 0; i < v.length; i++) d |= v.charCodeAt(i) ^ mac.charCodeAt(i)
    return d === 0
  })
  if (!ok) throw new Error('bad signature')
}

/* ---------------- Email content ---------------- */
// One language per mail: English or Hindi, from the account's app language (user_metadata.mail_lang).

type Copy = { subject: string; icon: MailIcon; title: string; line: string; button: string; codeLabel: string; preheader: string; safety: string; expires: string }

const COPY: Record<MailLang, Record<string, Copy>> = {
  en: {
    signup: {
      subject: 'Your PrintQR code', icon: 'mail', title: 'Confirm your email',
      line: 'One last step. Enter this code in PrintQR, or tap the button below, and your shop account is ready.',
      button: 'Confirm email', codeLabel: 'Your code', preheader: 'Your PrintQR signup code',
      safety: 'Didn’t sign up for PrintQR? You can ignore this email. Nothing will happen to your account.', expires: 'The code works for a short time only.'
    },
    recovery: {
      subject: 'Reset your PrintQR password', icon: 'key', title: 'Reset your password',
      line: 'Forgot your password? No problem. Tap the button below to set a new one.',
      button: 'Set new password', codeLabel: 'Code', preheader: 'Set a new PrintQR password',
      safety: 'Didn’t ask for this? Ignore this email. Your password stays the same.', expires: 'This link works for a short time only.'
    },
    magiclink: {
      subject: 'Your PrintQR login link', icon: 'magic', title: 'Log in to PrintQR',
      line: 'Log in with one tap. No password needed.',
      button: 'Log in', codeLabel: 'Code', preheader: 'Your one-tap login link',
      safety: 'Didn’t try to log in? Ignore this email. Your account is safe.', expires: 'This link works for a short time only.'
    },
    invite: {
      subject: 'You are invited to PrintQR', icon: 'ticket', title: 'You’re invited',
      line: 'You have been invited to PrintQR. Tap the button to accept and create your password.',
      button: 'Accept invite', codeLabel: 'Code', preheader: 'Accept your PrintQR invite',
      safety: 'Not expecting this invite? You can ignore it.', expires: ''
    },
    email_change: {
      subject: 'Confirm your new email for PrintQR', icon: 'mail', title: 'Confirm email change',
      line: 'The email on your PrintQR account is being changed. Tap the button to confirm.',
      button: 'Confirm change', codeLabel: 'Code', preheader: 'Confirm your new PrintQR email',
      safety: 'Didn’t make this change? Change your password right away.', expires: ''
    },
    reauthentication: {
      subject: 'Your PrintQR confirmation code', icon: 'shield', title: 'Confirmation code',
      line: 'Enter this code to confirm it’s you.',
      button: '', codeLabel: 'Your code', preheader: 'Your PrintQR confirmation code',
      safety: 'Didn’t ask for this? Ignore this email and change your password.', expires: 'The code works for a short time only.'
    }
  },
  hi: {
    signup: {
      subject: 'आपका PrintQR कोड', icon: 'mail', title: 'अपना ईमेल कन्फ़र्म करें',
      line: 'बस एक कदम और। यह कोड PrintQR में डालें या नीचे बटन दबाएँ, आपका दुकान अकाउंट तैयार हो जाएगा।',
      button: 'ईमेल कन्फ़र्म करें', codeLabel: 'आपका कोड', preheader: 'आपका PrintQR साइनअप कोड',
      safety: 'आपने PrintQR पर साइनअप नहीं किया? तो इस ईमेल को अनदेखा करें। आपके अकाउंट को कुछ नहीं होगा।', expires: 'यह कोड थोड़ी देर ही चलेगा।'
    },
    recovery: {
      subject: 'अपना PrintQR पासवर्ड बदलें', icon: 'key', title: 'नया पासवर्ड बनाएँ',
      line: 'पासवर्ड भूल गए? कोई बात नहीं। नया पासवर्ड बनाने के लिए नीचे बटन दबाएँ।',
      button: 'नया पासवर्ड बनाएँ', codeLabel: 'कोड', preheader: 'नया PrintQR पासवर्ड बनाएँ',
      safety: 'आपने यह नहीं माँगा? तो इस ईमेल को अनदेखा करें। आपका पासवर्ड नहीं बदलेगा।', expires: 'यह लिंक थोड़ी देर ही चलेगा।'
    },
    magiclink: {
      subject: 'आपका PrintQR लॉग इन लिंक', icon: 'magic', title: 'PrintQR में लॉग इन करें',
      line: 'एक टैप में लॉग इन करें। पासवर्ड की ज़रूरत नहीं।',
      button: 'लॉग इन करें', codeLabel: 'कोड', preheader: 'एक टैप वाला लॉग इन लिंक',
      safety: 'आपने लॉग इन नहीं किया? तो इस ईमेल को अनदेखा करें। आपका अकाउंट सुरक्षित है।', expires: 'यह लिंक थोड़ी देर ही चलेगा।'
    },
    invite: {
      subject: 'आपको PrintQR पर बुलाया गया है', icon: 'ticket', title: 'आपको बुलाया गया है',
      line: 'आपको PrintQR पर बुलाया गया है। इनवाइट स्वीकार करने और पासवर्ड बनाने के लिए बटन दबाएँ।',
      button: 'इनवाइट स्वीकार करें', codeLabel: 'कोड', preheader: 'अपना PrintQR इनवाइट स्वीकार करें',
      safety: 'यह इनवाइट अपेक्षित नहीं था? तो इसे अनदेखा करें।', expires: ''
    },
    email_change: {
      subject: 'PrintQR के लिए नया ईमेल कन्फ़र्म करें', icon: 'mail', title: 'ईमेल बदलने की पुष्टि करें',
      line: 'आपके PrintQR अकाउंट का ईमेल बदला जा रहा है। पुष्टि के लिए बटन दबाएँ।',
      button: 'पुष्टि करें', codeLabel: 'कोड', preheader: 'अपना नया PrintQR ईमेल कन्फ़र्म करें',
      safety: 'यह बदलाव आपने नहीं किया? तो तुरंत अपना पासवर्ड बदलें।', expires: ''
    },
    reauthentication: {
      subject: 'आपका PrintQR पुष्टि कोड', icon: 'shield', title: 'पुष्टि कोड',
      line: 'यह आप ही हैं, यह पक्का करने के लिए यह कोड डालें।',
      button: '', codeLabel: 'आपका कोड', preheader: 'आपका PrintQR पुष्टि कोड',
      safety: 'आपने यह नहीं माँगा? तो इस ईमेल को अनदेखा करें और पासवर्ड बदलें।', expires: 'यह कोड थोड़ी देर ही चलेगा।'
    }
  }
}

function link(type: string, hash: string, redirect: string): string {
  const u = new URL(`${SUPABASE_URL}/auth/v1/verify`)
  u.searchParams.set('token', hash)
  u.searchParams.set('type', type)
  if (redirect) u.searchParams.set('redirect_to', redirect)
  return u.toString()
}

function render(type: string, url: string | null, code: string | undefined, lang: MailLang, name: string) {
  const c = COPY[lang][type] || COPY[lang].magiclink
  const hi = name ? (lang === 'hi' ? `नमस्ते ${name},` : `Hi ${name},`) : (lang === 'hi' ? 'नमस्ते,' : 'Hi there,')
  const body = [
    hello(hi),
    para(c.line),
    code ? codeBox(code, c.codeLabel) : '',
    url && c.button ? button(url, c.button) : '',
    c.expires ? para(c.expires, true) : '',
    url && c.button ? fallbackLink(url, lang) : '',
    note(c.safety)
  ].join('\n')
  const html = layout(c.title, body, { icon: c.icon, lang, preheader: code ? `${c.preheader}: ${code}` : c.preheader })
  const text = `${hi}\n\n${c.line}\n\n${code ? `${c.codeLabel}: ${code}\n` : ''}${url && c.button ? `${c.button}: ${url}\n` : ''}${c.expires ? `${c.expires}\n` : ''}\n${c.safety}\n\nPrintQR · print.receipto.in`
  return { subject: c.subject, html, text }
}

function hookError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { http_code: status, message } }), { status, headers: { 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return hookError(405, 'method not allowed')
  const body = await req.text()
  try {
    await verify(req, body)
  } catch (e) {
    console.error('hook signature', e)
    return hookError(401, 'invalid signature')
  }
  try {
    const { user, email_data: d } = JSON.parse(body) as Hook
    const type = d.email_action_type
    const redirect = d.redirect_to || d.site_url || ''
    const jobs: { to: string; hash?: string; code?: string }[] = []
    if (type === 'email_change') {
      // Supabase quirk: token_hash_new goes with the CURRENT email, token_hash with the NEW one.
      const newEmail = user.new_email || user.email_new || ''
      if (user.email && d.token_hash_new) jobs.push({ to: user.email, hash: d.token_hash_new, code: d.token_new })
      if (newEmail && d.token_hash) jobs.push({ to: newEmail, hash: d.token_hash, code: d.token })
      if (!jobs.length && user.email && d.token_hash) jobs.push({ to: user.email, hash: d.token_hash, code: d.token })
    } else if (type === 'reauthentication') {
      if (user.email) jobs.push({ to: user.email, code: d.token })
    } else if (user.email) {
      jobs.push({ to: user.email, hash: d.token_hash, code: type === 'signup' ? d.token : undefined })
    }
    if (!jobs.length) return hookError(400, 'no recipient')
    const meta = user.user_metadata || {}
    const lang = mailLang(meta.mail_lang)
    // Security audit 2026-12-11: anyone can sign up with someone else's email and any name, so the greeting
    // only uses a plain first name (letters, ' and -). Anything else ("Visit evil.com", digits) -> "Hi there".
    const first = typeof meta.full_name === 'string' ? meta.full_name.trim().split(/\s+/)[0] : ''
    const name = /^[\p{L}\p{M}'’-]{1,30}$/u.test(first) ? first : ''
    const mails = jobs.map((j) => ({ to: j.to, ...render(type, j.hash ? link(type, j.hash, redirect) : null, j.code, lang, name) }))
    // Supabase Auth gives this hook only 5 seconds. A cold start plus the Google token + Gmail send can take longer,
    // so Auth showed "Failed to reach hook" even though the mail went out. Reply at once and send in the background;
    // failures are still recorded in ops_events.
    const work = (async () => {
      for (const m of mails) {
        try {
          await sendMail(m.to, m.subject, m.html, m.text)
        } catch (e) {
          console.error('send-email', e)
          await logOps('send-email', e)
        }
      }
    })()
    const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime
    if (rt?.waitUntil) rt.waitUntil(work)
    else await work
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    console.error('send-email', e)
    await logOps('send-email', e)
    return hookError(500, e instanceof Error ? e.message : 'send failed')
  }
})
