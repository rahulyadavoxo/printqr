import { PUBLIC_BASE } from './app'
import { replaceRoute } from './router'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL, supabase } from './supabase'

/*
 * Password reset with HashRouter.
 *
 * The reset email is requested with a separate "implicit" client, so the link works even when it is
 * opened in another browser than the one that asked for it (PKCE links only work in the same browser).
 * Supabase then redirects to the site root with the tokens in the URL hash:
 *   https://site/#access_token=...&refresh_token=...&type=recovery
 * HashRouter would read that as a route, so captureAuthHash() runs in main.tsx BEFORE the router
 * renders: it takes the tokens, rewrites the URL to /reset (#/reset on hash hosts) and starts the session.
 * normalizeRouteUrl() then turns any remaining #/x route into the path form on print.receipto.in.
 * A PKCE-style link (?code=...) is still handled by the main client, which fires PASSWORD_RECOVERY;
 * App listens for that event and opens /reset.
 */

type Tokens = { access_token: string; refresh_token: string }

let sessionPromise: Promise<boolean> | null = null
let urlError: string | null = null
let recoveryClient: SupabaseClient | null = null

// Path routes on print.receipto.in (history.replaceState to /reset), #/reset on hash hosts - see router.ts
const setHash = replaceRoute

/* Security audit 2026-12-02 (login CSRF): "type=recovery" in the hash can be written by anyone, so a
 * crafted link with the attacker's own tokens would sign the visitor into the attacker's account.
 * - Only recovery links are taken from the hash (sign-up / magic links use PKCE ?code=, same browser only).
 * - A recovery link signs in straight away only in the browser that asked for it (RESET_ASKED, 24 h), and
 *   only when Supabase says the link's account is the email typed there (audit #2, L1: RESET_ASKED_FOR keeps a
 *   SHA-256 of it). Otherwise the visitor must first type the account's email; a forged link's email is
 *   the attacker's, which the visitor does not know. */
const RESET_ASKED = 'pq-reset-asked'
const RESET_ASKED_FOR = 'pq-reset-asked-for'
const RESET_TTL = 24 * 60 * 60 * 1000
let pending: { tokens: Tokens; email: string } | null = null
/* Security audit 2026-12-11: /reset may only set a password for a session that came from a reset link
 * (or a reset code) in this page load. Any other signed-in session (App lock screen, a borrowed PC) gets
 * "link invalid" instead of a free password change. */
let recoveryStarted = false
/** Marker for a Supabase error in the URL; Login shows its own text, never the text from the link. */
export const AUTH_LINK_ERROR = 'pq-auth-link-error'

function resetAskedHere(): boolean {
  try {
    const at = Number(localStorage.getItem(RESET_ASKED) || 0)
    return at > 0 && Date.now() - at < RESET_TTL
  } catch {
    return false
  }
}

async function emailHash(email: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.trim().toLowerCase()))
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Is this the email the reset was asked for in this browser? */
async function askedFor(email: string): Promise<boolean> {
  try {
    const want = localStorage.getItem(RESET_ASKED_FOR)
    return !!want && !!email && want === (await emailHash(email))
  } catch {
    return false
  }
}

function tokenEmail(jwt: string): string {
  try {
    const b = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(b + '='.repeat((4 - (b.length % 4)) % 4)))
    return String(claims.email || '').trim().toLowerCase()
  } catch {
    return ''
  }
}

function startSession(tokens: Tokens): Promise<boolean> {
  recoveryStarted = true
  sessionPromise = supabase.auth
    .setSession(tokens)
    .then(({ error }) => !error)
    .catch(() => false)
  return sessionPromise
}

/** Call when a reset session starts outside the hash link (PKCE PASSWORD_RECOVERY event, SMS reset code). */
export function markRecoverySession(): void {
  recoveryStarted = true
}

/**
 * Security audit 2026-12-11: the email inside the link's access token is not proof of anything (anyone can
 * write a JWT payload; an expired one is simply refreshed with the refresh token). So the tokens are first
 * tried on a throw-away client that keeps nothing: Supabase itself says whose session it is (setSession
 * checks the access token with /auth/v1/user, or refreshes it). Returns the server's session and email.
 */
async function verifiedSession(tokens: Tokens): Promise<{ tokens: Tokens; email: string } | null> {
  try {
    const check = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'printqr-reset-check' }
    })
    const { data, error } = await check.auth.setSession(tokens)
    const s = data.session
    if (error || !s || !data.user) return null
    return {
      tokens: { access_token: s.access_token, refresh_token: s.refresh_token },
      email: String(data.user.email || '').trim().toLowerCase()
    }
  } catch {
    return null
  }
}

/** True when a reset link from another browser waits for the account's email (see confirmResetEmail). */
export function resetNeedsEmail(): boolean {
  return pending !== null
}

/** Starts the reset session when the typed email is the link's account. */
export async function confirmResetEmail(email: string): Promise<boolean> {
  if (!pending) return false
  const typed = email.trim().toLowerCase()
  if (!pending.email || typed !== pending.email) return false
  // The link's own claim matched; now ask Supabase whose session it really is.
  const real = await verifiedSession(pending.tokens)
  if (!real || !real.email || real.email !== typed) return false
  pending = null
  return startSession(real.tokens)
}

/** Call after the new password is saved. */
export function clearResetAsked(): void {
  try {
    localStorage.removeItem(RESET_ASKED)
    localStorage.removeItem(RESET_ASKED_FOR)
  } catch { /* private mode */ }
}

export function captureAuthHash(): void {
  const h = window.location.hash
  if (!h || h.length < 2 || h.startsWith('#/')) return
  let p: URLSearchParams
  try {
    p = new URLSearchParams(h.slice(1))
  } catch {
    return
  }
  const access_token = p.get('access_token')
  const refresh_token = p.get('refresh_token')
  // Only links Supabase itself emails us (reset password, confirm email, invite) may sign someone in.
  // A link like print.receipto.in/#access_token=... made by someone else (session fixation) is ignored.
  const type = p.get('type') || ''
  if (access_token && refresh_token && type !== 'recovery') {
    setHash('/login')
    return
  }
  if (access_token && refresh_token) {
    const tokens: Tokens = { access_token, refresh_token }
    setHash('/reset')
    if (resetAskedHere()) {
      // Asked here: still ask Supabase whose session it is, and sign in only when it is the email typed
      // here. A link for another account (a forged one) falls back to "type the account's email".
      recoveryStarted = true
      sessionPromise = (async () => {
        const real = await verifiedSession(tokens)
        if (!real) return false
        if (real.email && (await askedFor(real.email))) return startSession(real.tokens)
        pending = { tokens, email: tokenEmail(access_token) }
        return false
      })()
    } else pending = { tokens, email: tokenEmail(access_token) }
    return
  }
  const err = p.get('error_description') || p.get('error')
  if (err) {
    // The text in the link is written by whoever made the link: never show it on the real login page.
    urlError = AUTH_LINK_ERROR
    setHash('/login')
  }
}

/** Error Supabase put in the URL (for example an expired link). */
export function peekAuthUrlError(): string | null {
  return urlError
}

/** Set by App when a ?code= sign-in link could not be used (QA #4: an older confirm link after a newer one was sent). */
export function setAuthUrlError(text: string): void {
  urlError = text
}

export function clearAuthUrlError(): void {
  urlError = null
}

/** Resolves true when there is a session that may set a new password. */
export async function recoverySessionReady(): Promise<boolean> {
  if (pending) return false
  if (!recoveryStarted) return false
  if (sessionPromise) return sessionPromise
  const { data } = await supabase.auth.getSession()
  return Boolean(data.session)
}

export async function sendResetEmail(email: string, captchaToken?: string | null) {
  if (!recoveryClient) {
    recoveryClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        flowType: 'implicit',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'printqr-recovery'
      }
    })
  }
  try {
    localStorage.setItem(RESET_ASKED, String(Date.now()))
    localStorage.setItem(RESET_ASKED_FOR, await emailHash(email))
  } catch { /* private mode, or no crypto.subtle: the link then asks for the email */
    try { localStorage.removeItem(RESET_ASKED_FOR) } catch { /* private mode */ }
  }
  return recoveryClient.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: PUBLIC_BASE,
    captchaToken: captchaToken || undefined
  })
}
