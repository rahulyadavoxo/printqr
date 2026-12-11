import { nativeBridge } from './app'
import { supabase } from './supabase'
import { removeWebPush, setupWebPush, syncWebPushLang } from './webpush'

/**
 * Security audit 2026-12-11 (v54): a random secret kept on this device (never cleared at logout). A push token
 * can only move to another login when the request comes with the same device secret, and this device can
 * remove its own token later even when the logout's server delete failed (see flushPushOrphans).
 */
const DEVICE_SECRET_KEY = 'pq-push-device'
export function pushDevice(): string {
  try {
    let v = localStorage.getItem(DEVICE_SECRET_KEY) || ''
    if (!/^[0-9a-f]{64}$/.test(v)) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('')
      localStorage.setItem(DEVICE_SECRET_KEY, v)
    }
    return v
  } catch {
    return ''
  }
}

// Tokens whose server delete failed at logout: { token, owner }. Removed on the next start (forget_push_token).
const ORPHANS_KEY = 'pq-push-orphans'
type Orphan = { token: string; owner: string }
function readOrphans(): Orphan[] {
  try {
    const v = JSON.parse(localStorage.getItem(ORPHANS_KEY) || '[]') as Orphan[]
    return Array.isArray(v) ? v.filter((o) => o && typeof o.token === 'string' && typeof o.owner === 'string') : []
  } catch { return [] }
}
function writeOrphans(list: Orphan[]) {
  try {
    if (list.length) localStorage.setItem(ORPHANS_KEY, JSON.stringify(list.slice(-10)))
    else localStorage.removeItem(ORPHANS_KEY)
  } catch { /* ignore */ }
}
/** Removes a token from the server for the login that had it; remembered for later when that fails. */
export async function dropPushToken(token: string): Promise<void> {
  if (!token) return
  const owner = (await supabase.auth.getSession().catch(() => null))?.data.session?.user.id || ''
  const { error } = await supabase.rpc('unregister_push_token', { p_token: token }).then((r) => r, (e) => ({ error: e }))
  if (error && owner) writeOrphans([...readOrphans().filter((o) => o.token !== token), { token, owner }])
}
/** Retry the server delete of tokens a failed logout left behind (needs no login: the device secret proves it). */
export async function flushPushOrphans(): Promise<void> {
  const list = readOrphans()
  if (!list.length) return
  const device = pushDevice()
  const left: Orphan[] = []
  for (const o of list) {
    const { error } = await supabase.rpc('forget_push_token', { p_token: o.token, p_device: device, p_owner: o.owner })
      .then((r) => r, (e) => ({ error: e }))
    if (error) left.push(o)
  }
  writeOrphans(left)
}

/** UI language saved by i18n (printqr-lang); push texts are sent only in this language (v18). */
export function pushLang(): 'en' | 'hi' {
  try { return localStorage.getItem('printqr-lang') === 'hi' ? 'hi' : 'en' } catch { return 'en' }
}

/** Language switched (i18n fires 'pq-lang'): save it with this device's push tokens. */
if (typeof window !== 'undefined') {
  window.addEventListener('pq-lang', () => {
    let token = ''
    try { token = localStorage.getItem('pq-push-token') || '' } catch { /* ignore */ }
    if (token) void supabase.rpc('register_push_token', { p_token: token, p_platform: 'android', p_lang: pushLang(), p_device: pushDevice() })
    void syncWebPushLang(pushLang())
  })
}

/** Android app: register this phone for new-order push notifications (Firebase). Safe to call often. */
export function setupPush() {
  const b = nativeBridge()
  if (!b?.pushToken) {
    // Browser (not the Windows app, which keeps itself alive in the tray instead)
    if (!(window as unknown as { PQDesktop?: unknown }).PQDesktop) void setupWebPush()
    return
  }
  const register = (token: string) => {
    if (!token) return
    try { localStorage.setItem('pq-push-token', token) } catch { /* ignore */ }
    void supabase.rpc('register_push_token', { p_token: token, p_platform: 'android', p_lang: pushLang(), p_device: pushDevice() }).then(({ error }) => {
      try { localStorage.setItem('pq-push-state', error ? 'save: ' + (error.message || error.code || 'error').slice(0, 80) : 'ok') } catch { /* ignore */ }
    })
  }
  ;(window as unknown as { __pqPush?: (t: string) => void }).__pqPush = register
  try {
    register(b.pushToken())
    b.askNotify?.()
  } catch {
    /* old app without push */
  }
}

/** Before sign out: stop sending this account's orders to this phone. */
export async function removePush() {
  // Web + app tokens are removed in parallel (each is one network call)
  await Promise.all([removeWebPush(), removeAppPush()])
}

async function removeAppPush() {
  let token = ''
  try { token = localStorage.getItem('pq-push-token') || '' } catch { /* ignore */ }
  if (!token) return
  // Security audit 2026-12-11: the local token goes even when the server delete fails; that one is retried later.
  try { localStorage.removeItem('pq-push-token') } catch { /* ignore */ }
  await dropPushToken(token)
}

/** One-line push state for Settings (app only): ok, or what is stuck. */
export function pushStatus(): string {
  const b = nativeBridge()
  if (!b?.pushToken) return ''
  try {
    if (b.notifyAllowed && !b.notifyAllowed()) return 'notifications blocked'
    const err = b.pushError?.() || ''
    if (err) return err
    const st = localStorage.getItem('pq-push-state') || ''
    if (st) return st
    return localStorage.getItem('pq-push-token') ? 'saving' : 'waiting for token'
  } catch {
    return ''
  }
}

/** Plain push state for shop owners: on, blocked, or not ready yet ('' outside the app). The raw text is pushStatus(), admins only. */
export function pushState(): '' | 'on' | 'blocked' | 'pending' {
  const raw = pushStatus()
  if (!raw) return ''
  if (raw === 'ok') return 'on'
  if (raw === 'notifications blocked') return 'blocked'
  return 'pending'
}

// ---------------- Customer "order ready" alert inside the Android app (v18) ----------------
const APP_READY_KEY = 'pq-ready-app'

/** Android app with the push bridge (app 1.5.21+). */
export function appPushSupported(): boolean {
  const b = nativeBridge()
  return !!b?.pushToken && !!b.askNotify
}

/** Notifications allowed for the app (Android 13+ asks; older phones allow unless turned off). */
export function appNotifyAllowed(): boolean {
  try {
    const b = nativeBridge()
    return !b?.notifyAllowed || b.notifyAllowed()
  } catch {
    return false
  }
}

/** True once this phone said yes to a "ready" alert, so later orders register quietly. */
export function appReadyOptedIn(): boolean {
  try { return localStorage.getItem(APP_READY_KEY) === '1' } catch { return false }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The app's Firebase token: the saved one, or the one that arrives through window.__pqPush. */
async function appToken(waitMs: number): Promise<string> {
  const b = nativeBridge()
  if (!b?.pushToken) return ''
  const w = window as unknown as { __pqPush?: (t: string) => void }
  const prev = w.__pqPush
  let got = ''
  // Keep the owner's own registration (setupPush) working while we listen.
  w.__pqPush = (t: string) => { got = t || got; prev?.(t) }
  try {
    got = b.pushToken() || ''
    const end = Date.now() + waitMs
    while (!got && Date.now() < end) await sleep(250)
    return got
  } catch {
    return ''
  } finally {
    if (w.__pqPush !== prev) w.__pqPush = prev
  }
}

/**
 * Native permission dialog (Android 13+). App 1.5.32+ answers through window.__pqNotify(granted);
 * older apps do not, so also poll notifyAllowed() until the time runs out.
 */
async function askAppNotify(): Promise<boolean> {
  const b = nativeBridge()
  if (!b?.askNotify) return appNotifyAllowed()
  const w = window as unknown as { __pqNotify?: (granted: boolean) => void }
  let answer: boolean | null = null
  w.__pqNotify = (g: boolean) => { answer = !!g }
  try {
    b.askNotify()
    const end = Date.now() + 60000
    while (answer === null && !appNotifyAllowed() && Date.now() < end) await sleep(300)
    return appNotifyAllowed()
  } finally {
    w.__pqNotify = undefined
  }
}

/**
 * Status page inside the app: ask for notification permission natively (when `ask`), take the FCM
 * token and register it for this order, the same way the browser's web-push token is stored.
 */
export async function appNotifyWhenReady(orderId: string, key: string, ask = true): Promise<'on' | 'denied' | 'off'> {
  const b = nativeBridge()
  if (!b?.pushToken) return 'off'
  try {
    if (!appNotifyAllowed()) {
      if (!ask) return 'off'
      if (!(await askAppNotify())) return 'denied'
    }
    const token = await appToken(ask ? 15000 : 4000)
    if (!token) return 'off'
    const { error } = await supabase.rpc('register_order_push', { p_order_id: orderId, p_key: key, p_token: token })
    if (error) return 'off'
    if (ask) { try { localStorage.setItem(APP_READY_KEY, '1') } catch { /* ignore */ } }
    return 'on'
  } catch (e) {
    console.warn('app ready push', e)
    return 'off'
  }
}
