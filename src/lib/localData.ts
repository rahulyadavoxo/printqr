/**
 * Security audit 2026-12-11: what a signed-in shop owner leaves on this device is removed when the login ends
 * (logout, "Forgot PIN", or a session that could not be refreshed): saved signatures, the editor's Recent
 * documents (IndexedDB), and the cached team / support messages. Push tokens are removed by removePush().
 */
export const SIGNED_OUT_EVENT = 'pq-signed-out'

export function clearLocalData(): void {
  try { localStorage.removeItem('pq_signs') } catch { /* ignore */ }
  try { if ('indexedDB' in window) indexedDB.deleteDatabase('pq-editor') } catch { /* ignore */ }
  try { window.dispatchEvent(new Event(SIGNED_OUT_EVENT)) } catch { /* ignore */ }
}
