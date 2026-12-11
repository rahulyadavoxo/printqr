// POST (JWT required): send the logged-in user one welcome mail from your Gmail, once.
// Only after the email is confirmed. The "sent" flag lives in the user's app_metadata (users can't edit it).
import { button, hello, label, layout, mailLang, note, para, sendMail, steps as stepList } from '../_shared/gmail.ts'
import { logOps } from '../_shared/ops.ts'

const URL_ = Deno.env.get('SUPABASE_URL') || ''
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const SITE = 'https://print.receipto.in/'
const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405)
  try {
    const auth = req.headers.get('Authorization') || ''
    const me = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: Deno.env.get('SUPABASE_ANON_KEY') || KEY, Authorization: auth } })
    if (!me.ok) return reply({ error: 'not_logged_in' }, 401)
    const user = (await me.json()) as { id: string; email?: string; email_confirmed_at?: string | null; app_metadata?: Record<string, unknown> }
    // Mobile-number (OTP) accounts have no email: nothing to send.
    if (!user.email) return reply({ ok: false, reason: 'no_email' })
    if (!user.email_confirmed_at) return reply({ ok: false, reason: 'not_confirmed' })
    if (user.app_metadata?.welcome_sent) return reply({ ok: true, already: true })

    // Mark first so two tabs never send twice.
    const mark = await fetch(`${URL_}/auth/v1/admin/users/${user.id}`, {
      method: 'PUT',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_metadata: { ...(user.app_metadata || {}), welcome_sent: new Date().toISOString() } })
    })
    if (!mark.ok) throw new Error(`mark failed ${mark.status}`)

    // One language per mail: the app's language (sent in the body), else the account's saved mail_lang.
    let bodyLang: unknown
    try { bodyLang = ((await req.json()) as { lang?: unknown }).lang } catch { /* empty body */ }
    const meta = (user as { user_metadata?: Record<string, unknown> }).user_metadata || {}
    const lang = mailLang(bodyLang ?? meta.mail_lang)
    // Security audit 2026-12-11 (L2): same rule as send-email: anyone can sign up with someone else's email and
    // any name, so only a plain first name (letters, ' and -) is used. Anything else -> "Hi there".
    const given = typeof meta.full_name === 'string' ? meta.full_name.trim().split(/\s+/)[0] : ''
    const first = /^[\p{L}\p{M}'’-]{1,30}$/u.test(given) ? given : ''
    const W = lang === 'hi' ? {
      subject: 'PrintQR में आपका स्वागत है', title: 'PrintQR में आपका स्वागत है', hi: first ? `नमस्ते ${first},` : 'नमस्ते,',
      line: 'आपका दुकान अकाउंट बन गया है। अब ग्राहक बिना किसी ऐप या WhatsApp के, सिर्फ़ QR स्कैन करके प्रिंट के लिए फ़ाइल भेज सकते हैं।',
      label: '3 आसान कदम', button: 'डैशबोर्ड खोलें', note: 'कोई सवाल हो तो बस इस ईमेल का जवाब दें, हम मदद करेंगे।',
      pre: 'आपकी दुकान तैयार है। पहला प्रिंट ऑर्डर पाने के 3 आसान कदम।',
      steps: ['दुकान का नाम और प्रिंट रेट सेट करें।', 'अपना QR प्रिंट करके काउंटर पर लगाएँ।', 'ग्राहक QR स्कैन करके फ़ाइल भेजेगा, ऑर्डर डैशबोर्ड पर आ जाएगा।']
    } : {
      subject: 'Welcome to PrintQR', title: 'Welcome to PrintQR', hi: first ? `Hi ${first},` : 'Hi there,',
      line: 'Your shop account is ready. Customers can now send files for printing just by scanning your QR, with no app or WhatsApp needed.',
      label: 'Get started in 3 steps', button: 'Open dashboard', note: 'Any questions? Just reply to this email and we’ll help.',
      pre: 'Your shop is ready. 3 quick steps to your first print order.',
      steps: ['Set your shop name and print rates.', 'Print your QR and put it on the counter.', 'Customers scan it and send files. Orders show up on your dashboard.']
    }
    const html = layout(W.title, [
      hello(W.hi),
      para(W.line),
      label(W.label),
      stepList(W.steps),
      button(`${SITE}dashboard`, W.button),
      note(W.note)
    ].join('\n'), { icon: 'store', lang, preheader: W.pre })
    const text = `${W.hi}\n\n${W.line}\n\n${W.steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\n${W.button}: ${SITE}dashboard\n\n${W.note}`
    await sendMail(user.email, W.subject, html, text)
    return reply({ ok: true })
  } catch (e) {
    console.error('send-welcome', e)
    await logOps('send-welcome', e, 'warn')
    return reply({ error: 'server_error', message: 'Something went wrong. Please try again.' }, 500)
  }
})
