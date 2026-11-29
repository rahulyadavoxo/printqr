/** Windows app (desktop/preload.js) adds window.PQDesktop: print order files straight to a printer. */
export type DesktopPrinter = { name: string; displayName: string; isDefault: boolean }
export type DesktopPrintJob = {
  url: string
  name: string
  copies: number
  color: boolean
  duplex: boolean
  pages?: string | null
  kind?: string
  printer?: string
}
export type DesktopApi = {
  version?: number
  /** Android app (1.5.156+): Wi-Fi (IPP) and USB OTG printers, printed by the app itself. */
  android?: boolean
  /** Android app: add a network printer by IP address (ip or ip:port). */
  addPrinter?: (ip: string) => Promise<{ ok: boolean; printer?: DesktopPrinter; error?: string }>
  printers: () => Promise<DesktopPrinter[]>
  print: (job: DesktopPrintJob) => Promise<{ ok: boolean; error?: string; detail?: string }>
  /** Windows app 1.5.34+: language of its own notifications and tray menu. */
  setLang?: (lang: string) => void
}

type AndroidPrintBridge = {
  directPrinters?: (cbId: string) => void
  directAddPrinter?: (ip: string, cbId: string) => void
  directPrint?: (jobJson: string, cbId: string) => void
}

let androidApi: DesktopApi | undefined
/** Android app: the same shape as the Windows app's PQDesktop, over window.PQ with answers on window.__pqPrint. */
function androidPrintApi(): DesktopApi | undefined {
  const W = window as unknown as { PQ?: AndroidPrintBridge; __pqPrint?: (id: string, json: string) => void }
  const b = W.PQ
  if (!b?.directPrint || !b.directPrinters) return undefined
  if (androidApi) return androidApi
  const waiting = new Map<string, (r: Record<string, unknown>) => void>()
  let seq = 0
  W.__pqPrint = (id, json) => {
    const f = waiting.get(id)
    if (!f) return
    waiting.delete(id)
    try { f(JSON.parse(json)) } catch { f({ ok: false, error: 'bad_answer' }) }
  }
  const call = (send: (id: string) => void, ms: number) => new Promise<Record<string, unknown>>((resolve) => {
    const id = 'p' + ++seq
    const timer = window.setTimeout(() => { if (waiting.delete(id)) resolve({ ok: false, error: 'timeout' }) }, ms)
    waiting.set(id, (r) => { window.clearTimeout(timer); resolve(r) })
    try { send(id) } catch { waiting.delete(id); window.clearTimeout(timer); resolve({ ok: false, error: 'bridge' }) }
  })
  androidApi = {
    android: true,
    printers: async () => {
      const r = await call((id) => b.directPrinters!(id), 60000)
      return (r.ok && Array.isArray(r.printers) ? r.printers : []) as DesktopPrinter[]
    },
    print: async (job) => {
      // USB access may wait for the person to allow it, so allow a few minutes for big files too
      const r = await call((id) => b.directPrint!(JSON.stringify(job), id), 5 * 60000)
      return { ok: !!r.ok, error: typeof r.error === 'string' ? r.error : undefined, detail: typeof r.detail === 'string' ? r.detail : undefined }
    },
    addPrinter: async (ip) => {
      if (!b.directAddPrinter) return { ok: false, error: 'old_app' }
      const r = await call((id) => b.directAddPrinter!(ip, id), 60000)
      return { ok: !!r.ok, printer: r.printer as DesktopPrinter | undefined, error: typeof r.error === 'string' ? r.error : undefined }
    }
  }
  return androidApi
}

export function desktopApi(): DesktopApi | undefined {
  return (window as unknown as { PQDesktop?: DesktopApi }).PQDesktop || androidPrintApi()
}

const PRINTABLE = /\.(pdf|jpe?g|png|gif|bmp|tiff?|webp)$/i
/** Word files etc. still go through Open / Print. */
export function canDirectPrint(fileName: string): boolean {
  return PRINTABLE.test(fileName)
}

const PRINTER_KEY = 'pq-printer'
export function savedPrinter(): string {
  try { return localStorage.getItem(PRINTER_KEY) || '' } catch { return '' }
}
export function savePrinter(name: string) {
  try { localStorage.setItem(PRINTER_KEY, name) } catch { /* ignore */ }
}
