// Sends PrintQR's mail. sendMail() is what the functions call:
//  1. Resend (a transactional mail service), when RESEND_API_KEY is set. From: MAIL_FROM (e.g. no-reply@receipto.in,
//     the domain must be verified in Resend).
//  2. Otherwise, or when Resend fails, your own Gmail through the Gmail API (same flow as Receipto's mailer.js).
// Secrets: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER. Optional MAIL_FROM_NAME,
//          RESEND_API_KEY, MAIL_FROM.

const FROM_NAME = Deno.env.get('MAIL_FROM_NAME') || 'PrintQR'
const enc = new TextEncoder()

function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
export const utf8B64 = (s: string) => bytesToB64(enc.encode(s))

let accessToken = ''
let accessExp = 0

async function gmailToken(): Promise<string> {
  if (accessToken && Date.now() < accessExp - 60_000) return accessToken
  const missing = ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'].filter((k) => !(Deno.env.get(k) || '').trim())
  if (missing.length) throw new Error(`Missing secret(s): ${missing.join(', ')}`)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: (Deno.env.get('GMAIL_CLIENT_ID') || '').trim(),
      client_secret: (Deno.env.get('GMAIL_CLIENT_SECRET') || '').trim(),
      refresh_token: (Deno.env.get('GMAIL_REFRESH_TOKEN') || '').trim()
    })
  })
  const data = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string; error_description?: string }
  if (!res.ok || !data.access_token) {
    // Google's error code is safe to log (invalid_grant = token expired/revoked, invalid_client = wrong client id/secret).
    throw new Error(`Gmail token request failed (${res.status}): ${data.error || ''} ${data.error_description || ''}`.trim())
  }
  accessToken = data.access_token
  accessExp = Date.now() + (Number(data.expires_in) || 3600) * 1000
  return accessToken
}

export async function sendGmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const sender = (Deno.env.get('GMAIL_SENDER') || '').trim()
  if (!sender) throw new Error('GMAIL_SENDER is not set')
  const boundary = `pq_${crypto.randomUUID()}`
  const raw = [
    `From: =?UTF-8?B?${utf8B64(FROM_NAME)}?= <${sender}>`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${utf8B64(subject)}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    utf8B64(text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    utf8B64(html),
    `--${boundary}--`,
    ''
  ].join('\r\n')
  const rawB64url = utf8B64(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${await gmailToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: rawB64url })
  })
  if (!res.ok) throw new Error(`Gmail send failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
}

async function sendResend(to: string, subject: string, html: string, text: string): Promise<void> {
  const key = (Deno.env.get('RESEND_API_KEY') || '').trim()
  const from = (Deno.env.get('MAIL_FROM') || '').trim()
  if (!from) throw new Error('MAIL_FROM is not set (needed with RESEND_API_KEY)')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: `${FROM_NAME} <${from}>`, to: [to], subject, html, text })
  })
  if (!res.ok) throw new Error(`Resend send failed (${res.status}): ${(await res.text()).slice(0, 200)}`)
}

/** Resend first (when configured), Gmail as the fallback. Throws only when every way failed. */
export async function sendMail(to: string, subject: string, html: string, text: string): Promise<void> {
  if ((Deno.env.get('RESEND_API_KEY') || '').trim()) {
    try {
      return await sendResend(to, subject, html, text)
    } catch (e) {
      console.error('Resend failed, trying Gmail:', e instanceof Error ? e.message : e)
      try {
        return await sendGmail(to, subject, html, text)
      } catch (g) {
        throw new Error(`${e instanceof Error ? e.message : e} | ${g instanceof Error ? g.message : g}`)
      }
    }
  }
  return sendGmail(to, subject, html, text)
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

const SITE_URL = 'https://print.receipto.in/'
const LOGO = 'https://print.receipto.in/logo-dark-mail.png'
const INK = '#0b1210'
const LIME = '#a6e22e'
const BRAND = '#3f6212'
const FONT = "'Segoe UI',Roboto,'Noto Sans Devanagari','Nirmala UI',Mangal,Helvetica,Arial,sans-serif"

/** Mail language: one language per mail (no mixed Hinglish). Taken from the account's chosen app language. */
export type MailLang = 'en' | 'hi'
export function mailLang(v: unknown): MailLang {
  return v === 'hi' ? 'hi' : 'en'
}

export type MailIcon = 'mail' | 'key' | 'magic' | 'ticket' | 'shield' | 'store'

export type LayoutOpts = {
  /** Hidden one-line preview text shown in the inbox list. */
  preheader?: string
  /** Icon above the title in the dark header: a name from public/mail/<name>.png (lime line icon, no emoji). */
  icon?: MailIcon
  /** Small line under the title in the header. */
  subtitle?: string
  lang?: MailLang
}

const FOOT: Record<MailLang, { tag: string; why: string; lang: string }> = {
  en: {
    tag: 'Scan the QR, send the file, collect the print.',
    why: 'You are getting this email because of your PrintQR account.',
    lang: 'Want emails in Hindi? Switch the language to हिंदी in the PrintQR app.'
  },
  hi: {
    tag: 'QR स्कैन करें, फ़ाइल भेजें, प्रिंट लें।',
    why: 'आपको यह ईमेल आपके PrintQR अकाउंट की वजह से मिला है।',
    lang: 'ईमेल English में चाहिए? PrintQR ऐप में भाषा English कर दें।'
  }
}

/**
 * PrintQR mail layout: soft page, one rounded card with a dark brand header, lime accents and a quiet footer.
 * Table-based with inline styles so it looks right in Gmail, Outlook and phone mail apps.
 * bodyHtml is already-escaped HTML.
 */
/** Founder signature at the end of every mail (same design as public/signature.html). */
function founderSig(lang: MailLang): string {
  const hi = lang === 'hi'
  const chip = 'display:inline-block;font-size:11px;font-weight:700;color:#14170f;text-decoration:none;border:1px solid #14170f;border-radius:11px;padding:2px 8px'
  const img = (f: string) => `${SITE_URL}${f}?v=4`
  return `<tr><td style="padding:0 32px 30px;font-family:${FONT}">
<div style="border-top:1px solid #e7eadf;padding-top:22px;font-size:15px;color:#2b3427;margin-bottom:14px">${hi ? 'धन्यवाद,' : 'Thanks,'}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif;color:#14170f"><tr>
<td style="vertical-align:middle;padding-right:10px;width:38px">
<a href="${SITE_URL}"><img src="${img('sig-printqr.png')}" width="38" height="38" alt="PrintQR" style="display:block;border:0"></a>
<div style="height:20px;line-height:20px;font-size:20px">&nbsp;</div>
<a href="https://www.receipto.in/"><img src="${img('sig-receipto.png')}" width="38" height="38" alt="Receipto" style="display:block;border:0"></a>
</td>
<td style="vertical-align:middle;border-left:2px solid #d4d7cf;padding-left:10px">
<div style="font-size:22px;font-weight:800;letter-spacing:-0.5px;line-height:1;color:#0b1210">Receipto</div>
<div style="padding-top:8px;font-size:15px;font-weight:800;color:#0b1210">Rahul Kumar</div>
<div style="font-size:12px;color:#5d6857">${hi ? 'संस्थापक' : 'Founder'} &middot; Receipto, PrintQR</div>
<div style="padding-top:4px;font-size:12px"><a href="mailto:rahulkumaryd7481@gmail.com" style="color:#14170f;text-decoration:none">rahulkumaryd7481@gmail.com</a></div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px"><tr>
<td style="padding:0 6px 6px 0"><a href="https://www.receipto.in/" style="${chip}">receipto.in</a></td>
<td style="padding:0 0 6px 0"><a href="${SITE_URL}" style="${chip}">print.receipto.in</a></td>
</tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:8px;vertical-align:middle"><a href="https://www.instagram.com/rahulyadav_oxo/" style="display:inline-block;text-decoration:none"><img src="${SITE_URL}sig-instagram.png?v=1" width="20" height="20" alt="Instagram" style="display:block;border:0"></a></td>
<td style="vertical-align:middle"><a href="${SITE_URL}login" style="display:inline-block;font-size:11px;font-weight:700;color:#a6e22e;background:#0b1210;text-decoration:none;border:1px solid #0b1210;border-radius:11px;padding:2px 10px">${hi ? 'साइन अप' : 'Sign Up'}</a></td>
</tr></table>
</td>
<td style="vertical-align:middle;padding-left:8px;width:84px"><img src="${img('sig-photo.gif')}" width="84" height="84" alt="Rahul Kumar" style="display:block;border:0"></td>
</tr></table>
</td></tr>`
}

export function layout(title: string, bodyHtml: string, opts: LayoutOpts = {}): string {
  const lang = opts.lang || 'en'
  const f = FOOT[lang]
  const pre = opts.preheader ? esc(opts.preheader) : ''
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#eef0e8;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${pre}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef0e8">
<tr><td align="center" style="padding:32px 12px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 1px 3px rgba(11,18,16,.08),0 12px 32px rgba(11,18,16,.06)">

<tr><td style="background:${INK};background-image:radial-gradient(circle at 100% 0%,rgba(166,226,46,.35) 0%,rgba(166,226,46,0) 55%),linear-gradient(160deg,#0b1210 0%,#16210f 100%);padding:28px 32px 32px">
  <img src="${LOGO}" width="120" height="48" alt="Print by Receipto" style="display:block;border:0">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr>
    ${opts.icon ? `<td style="vertical-align:middle;padding-right:14px"><div style="width:52px;height:52px;border-radius:16px;background:rgba(166,226,46,.14);text-align:center"><img src="${SITE_URL}mail/${opts.icon}.png" width="30" height="30" alt="" style="display:inline-block;border:0;margin-top:11px"></div></td>` : ''}
    <td style="vertical-align:middle">
      <h1 style="margin:0;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:800;color:#ffffff">${esc(title)}</h1>
      ${opts.subtitle ? `<div style="font-family:${FONT};font-size:14px;line-height:1.5;color:#c9ec8a;padding-top:4px">${esc(opts.subtitle)}</div>` : ''}
    </td>
  </tr></table>
</td></tr>
<tr><td style="height:4px;background:${LIME};font-size:0;line-height:0">&nbsp;</td></tr>

<tr><td style="padding:32px;font-family:${FONT};font-size:16px;line-height:1.65;color:#2b3427">
${bodyHtml}
</td></tr>
${founderSig(lang)}

<tr><td style="padding:18px 32px 22px;background:#f7f8f3;border-top:1px solid #e7eadf;font-family:${FONT};font-size:12px;line-height:1.6;color:#7b8574">
  <b style="color:#3b4535">PrintQR</b> · ${esc(f.tag)}<br>${esc(f.why)}<br>${esc(f.lang)}
</td></tr>

</table>
<div style="padding:16px 0 0;font-family:${FONT};font-size:12px"><a href="${SITE_URL}" style="color:${BRAND};text-decoration:none;font-weight:700">print.receipto.in</a></div>
</td></tr></table></body></html>`
}

/** Big lime call-to-action button (bulletproof table button), full width on phones. */
export function button(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:28px 0 6px"><tr>
<td align="center" style="background:${INK};border-radius:14px">
<a href="${esc(url)}" style="display:block;padding:16px 24px;font-family:${FONT};font-size:16px;font-weight:800;color:${LIME};text-decoration:none;border-radius:14px">${esc(label)} &rarr;</a>
</td></tr></table>`
}

/** Paragraph. text is plain text (escaped here). */
export function para(text: string, muted = false): string {
  return `<p style="margin:0 0 14px;color:${muted ? '#5d6857' : '#2b3427'};font-size:${muted ? '14px' : '16px'}">${esc(text)}</p>`
}

/** Small greeting line ("Hi Rahul,"). */
export function hello(text: string): string {
  return `<p style="margin:0 0 10px;color:#0b1210;font-size:17px;font-weight:700">${esc(text)}</p>`
}

/** Letter-spaced capitals only for Latin text (spacing breaks Devanagari joins). */
const caps = (t: string) => (/^[\x00-\x7F]*$/.test(t) ? 'letter-spacing:1.2px;text-transform:uppercase;' : '')

/** One-time code in a big box. */
export function codeBox(code: string, label: string): string {
  return `<div style="margin:24px 0 8px;font-size:12px;font-weight:700;${caps(label)}color:#5d6857">${esc(label)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
<td align="center" style="background:#f3fae4;border:1px solid #cfe9a0;border-radius:16px;padding:20px 10px;font-family:'SFMono-Regular',Consolas,'Courier New',monospace;font-size:36px;font-weight:800;letter-spacing:12px;color:${INK}">${esc(code)}</td>
</tr></table>`
}

/** Numbered steps, each a soft row with a lime number badge. */
export function steps(items: string[]): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:6px 0 4px">${items.map((x, i) => `
<tr><td style="padding:5px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f6f7f1;border-radius:14px"><tr>
<td width="46" style="padding:14px 0 14px 14px;vertical-align:top"><div style="width:30px;height:30px;line-height:30px;border-radius:10px;background:${LIME};color:${INK};font-weight:800;font-size:14px;text-align:center">${i + 1}</div></td>
<td style="padding:14px 16px 14px 8px;font-size:15px;line-height:1.5;color:#2b3427">${esc(x)}</td>
</tr></table></td></tr>`).join('')}</table>`
}

/** Section label above steps. */
export function label(text: string): string {
  return `<div style="margin:24px 0 6px;font-size:${caps(text) ? '12px' : '14px'};font-weight:700;${caps(text)}color:#5d6857">${esc(text)}</div>`
}

/** Small note box (security / tips). */
export function note(text: string): string {
  return `<div style="margin:24px 0 0;padding:14px 16px;background:#f6f7f1;border-left:3px solid ${LIME};border-radius:10px;font-size:13px;line-height:1.55;color:#5d6857">${esc(text)}</div>`
}

/** Fallback link under a button. */
export function fallbackLink(url: string, lang: MailLang = 'en'): string {
  const t = lang === 'hi' ? 'बटन काम न करे तो यह लिंक खोलें:' : 'If the button does not work, open this link:'
  return `<p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#7b8574">${t}<br><a href="${esc(url)}" style="color:${BRAND};word-break:break-all">${esc(url)}</a></p>`
}
