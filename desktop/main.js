// PrintQR for Windows: opens https://print.receipto.in in its own window.
// The app always shows the live site, so website updates reach it without reinstalling.
const { app, BrowserWindow, shell, ipcMain, Tray, Menu, nativeImage, Notification } = require('electron')
const { autoUpdater } = require('electron-updater')
const path = require('path')
const fs = require('fs')
const os = require('os')
const crypto = require('crypto')

const START = 'https://print.receipto.in/'
// Google login: Google blocks its sign-in page inside apps, so it opens in the normal browser and comes
// back to the app through printqr://auth?code=... (desktop-auth.html on the site forwards it here).
const PROTO = 'printqr'
const AUTH_HOST = 'asqgdgzxkdksoikmffmd.supabase.co'
// Pages allowed inside the app (login, payments, opening uploaded files to print).
// Supabase: only this project's own host, not every *.supabase.co site.
const INSIDE = [/^(print\.|www\.)?receipto\.in$/, /^asqgdgzxkdksoikmffmd\.supabase\.co$/, /(^|\.)razorpay\.com$/]
// Links that may leave the app for the browser / mail / phone / UPI apps. Nothing else (no file:, ms-*, etc.).
const EXTERNAL = new Set(['https:', 'http:', 'mailto:', 'tel:', 'upi:'])

function openOutside(url) {
  try {
    if (EXTERNAL.has(new URL(url).protocol)) shell.openExternal(url)
  } catch {
    /* not a valid URL: ignore */
  }
}

function allowedInside(url) {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && INSIDE.some((re) => re.test(u.hostname))
  } catch {
    return url.startsWith('blob:') || url.startsWith('data:')
  }
}

function isFileLink(url) {
  try {
    const u = new URL(url)
    return u.hostname === AUTH_HOST && u.pathname.includes('/storage/')
  } catch {
    return false
  }
}

function openFileWindow(url) {
  const w = new BrowserWindow({ width: 1000, height: 800, autoHideMenuBar: true, title: 'PrintQR',
    webPreferences: { contextIsolation: true, sandbox: true, plugins: true, spellcheck: false } })
  w.loadURL(url)
}

/** The main window must always show the site: if it is on a file or another page, go back to the dashboard. */
function ensureOnSite(w) {
  try {
    const u = new URL(w.webContents.getURL())
    if (u.hostname !== new URL(START).hostname) w.loadURL(START)
  } catch {
    w.loadURL(START)
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 360,
    minHeight: 560,
    title: 'PrintQR',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    show: !process.argv.includes('--hidden'),
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true, plugins: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (allowedInside(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 1000, height: 800 } }
    }
    openOutside(url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (e, url) => {
    if (!allowedInside(url)) {
      e.preventDefault()
      openOutside(url)
      return
    }
    // An uploaded file (Supabase storage link) never replaces the dashboard: it opens in its own window.
    if (isFileLink(url)) {
      e.preventDefault()
      openFileWindow(url)
    }
  })
  // Alt+Left / mouse Back goes back if the main window ever leaves the dashboard.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft' && win.webContents.canGoBack()) win.webContents.goBack()
  })
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward' && win.webContents.canGoBack()) win.webContents.goBack()
  })

  // Closing the window keeps PrintQR running in the tray, so new-order alerts still come.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })

  win.loadURL(START)
  return win
}

// ---------------------------------------------------------------------------
// Direct printing: the dashboard sends a short-lived signed link to an order file; the app downloads
// it to a temp file, prints it with SumatraPDF (bundled by pdf-to-printer) and deletes it again.
const FILE_HOST = 'asqgdgzxkdksoikmffmd.supabase.co'
const PRINTABLE = new Set(['pdf', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff', 'webp'])
const MAX_BYTES = 210 * 1024 * 1024

function trustedSender(e) {
  try {
    const u = new URL(e.senderFrame ? e.senderFrame.url : '')
    return u.protocol === 'https:' && u.hostname === 'print.receipto.in'
  } catch {
    return false
  }
}

function sumatraPath() {
  try {
    const dir = path.dirname(require.resolve('pdf-to-printer')).replace('app.asar', 'app.asar.unpacked')
    for (const d of [dir, path.join(dir, '..'), path.join(dir, 'dist')]) {
      if (!fs.existsSync(d)) continue
      const exe = fs.readdirSync(d).find((f) => /^SumatraPDF.*\.exe$/i.test(f))
      if (exe) return path.join(d, exe)
    }
  } catch {
    /* fall back to the library default */
  }
  return undefined
}

// Big phone photos (12+ MP) come out of many printer drivers as a blank page, and plenty of drivers
// ignore Sumatra's "monochrome" hint. So images are shrunk to A4 at 300 dpi and, for B/W jobs, turned
// grey here before they reach the printer. Returns the buffer to print and its extension.
const MAX_SIDE = 3508 // A4 long side at 300 dpi
// Some drivers (Epson L-series seen 2026-12-03) push a blank page when Sumatra prints a picture file,
// while PDFs print fine. So every JPG/PNG/BMP is put on an A4 PDF page here (turned with the picture,
// small margin), greyed for B/W jobs and shrunk to 300 dpi first. Returns the buffer to print and its extension.
function jpegPdf(jpeg, w, h) {
  const land = w > h
  const pw = land ? 842 : 595
  const ph = land ? 595 : 842
  const m = 14
  const k = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h)
  const dw = +(w * k).toFixed(2)
  const dh = +(h * k).toFixed(2)
  const x = +((pw - dw) / 2).toFixed(2)
  const y = +((ph - dh) / 2).toFixed(2)
  const content = `q ${dw} 0 0 ${dh} ${x} ${y} cm /Im0 Do Q`
  const parts = []
  const offs = []
  let len = 0
  const push = (b) => { const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'); parts.push(buf); len += buf.length }
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); for (const b of body) push(b); push('\nendobj\n') }
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'])
  obj(3, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`])
  obj(4, [`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream'])
  obj(5, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`])
  const xref = len
  let x2 = 'xref\n0 6\n0000000000 65535 f \n'
  for (let n = 1; n <= 5; n++) x2 += String(offs[n]).padStart(10, '0') + ' 00000 n \n'
  push(x2 + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return Buffer.concat(parts)
}

function prepareImage(buf, ext, color) {
  if (!['jpg', 'jpeg', 'png', 'bmp'].includes(ext)) return { buf, ext }
  let img = nativeImage.createFromBuffer(buf)
  if (img.isEmpty()) return { buf, ext }
  const { width, height } = img.getSize()
  if (Math.max(width, height) > MAX_SIDE) {
    const k = MAX_SIDE / Math.max(width, height)
    img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' })
  }
  if (!color) {
    const size = img.getSize()
    const px = Buffer.from(img.toBitmap()) // BGRA on Windows
    for (let i = 0; i < px.length; i += 4) {
      const y = Math.round(0.114 * px[i] + 0.587 * px[i + 1] + 0.299 * px[i + 2])
      px[i] = px[i + 1] = px[i + 2] = y
    }
    img = nativeImage.createFromBitmap(px, { width: size.width, height: size.height })
  }
  const size = img.getSize()
  return { buf: jpegPdf(img.toJPEG(92), size.width, size.height), ext: 'pdf' }
}

function setupPrinting() {
  ipcMain.handle('pq:printers', async (e) => {
    if (!trustedSender(e)) return []
    try {
      const list = await e.sender.getPrintersAsync()
      return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }))
    } catch {
      return []
    }
  })

  ipcMain.handle('pq:print', async (e, job) => {
    if (!trustedSender(e)) return { ok: false, error: 'untrusted' }
    if (process.platform !== 'win32') return { ok: false, error: 'not_windows' }
    let tmp = null
    try {
      const u = new URL(String(job && job.url))
      if (u.protocol !== 'https:' || u.hostname !== FILE_HOST || !u.pathname.startsWith('/storage/v1/object/sign/uploads/')) {
        return { ok: false, error: 'bad_url' }
      }
      const ext = String((job && job.name) || '').toLowerCase().split('.').pop()
      if (!PRINTABLE.has(ext)) return { ok: false, error: 'unsupported' }

      const res = await fetch(u.toString())
      if (!res.ok) return { ok: false, error: 'download_failed' }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0 || buf.length > MAX_BYTES) return { ok: false, error: 'download_failed' }
      let out = { buf, ext }
      try { out = prepareImage(buf, ext, !!job.color) } catch (err) { console.error('image prep failed', err) }
      tmp = path.join(os.tmpdir(), 'printqr-' + crypto.randomBytes(8).toString('hex') + '.' + out.ext)
      fs.writeFileSync(tmp, out.buf)

      const opts = {
        copies: Math.min(99, Math.max(1, parseInt(job.copies, 10) || 1)),
        monochrome: !job.color,
        side: job.duplex ? 'duplex' : 'simplex',
        // Passport / ID card sheets keep their exact size; other files shrink to fit the page.
        scale: job.kind === 'passport' || job.kind === 'idcard' ? 'noscale' : out.ext === 'pdf' ? 'shrink' : 'fit'
      }
      if (typeof job.printer === 'string' && job.printer.trim()) opts.printer = job.printer.trim()
      if (ext === 'pdf' && typeof job.pages === 'string' && /^[0-9][0-9,\- ]*$/.test(job.pages.trim())) {
        opts.pages = job.pages.replace(/\s+/g, '')
      }
      const exe = sumatraPath()
      if (exe) opts.sumatraPdfPath = exe

      const { print } = require('pdf-to-printer')
      await print(tmp, opts)
      return { ok: true }
    } catch (err) {
      console.error('print failed', err)
      return { ok: false, error: 'print_failed' }
    } finally {
      // Sumatra has finished spooling when print() resolves; remove the copy a little later.
      if (tmp) setTimeout(() => fs.unlink(tmp, () => {}), 15000)
    }
  })
}

// ---------------------------------------------------------------------------
// Language of the app's own texts (update notification, tray): the one picked on the site.
// The site sends it through preload (pq:lang); it is saved so the next start uses it too.
let lang = 'en'
const LANG_FILE = () => path.join(app.getPath('userData'), 'lang')
const TXT = {
  en: {
    updTitle: 'PrintQR update ready',
    updBody: (v) => `Version ${v} is downloaded. Click to restart and update.`,
    open: 'Open PrintQR',
    restart: 'Restart to update',
    autostart: 'Start with Windows',
    quit: 'Quit',
    tip: 'PrintQR – new orders will notify you'
  },
  hi: {
    updTitle: 'PrintQR अपडेट तैयार है',
    updBody: (v) => `वर्ज़न ${v} डाउनलोड हो गया है। रीस्टार्ट करके अपडेट करने के लिए क्लिक करें।`,
    open: 'PrintQR खोलें',
    restart: 'अपडेट के लिए रीस्टार्ट करें',
    autostart: 'Windows के साथ शुरू करें',
    quit: 'बंद करें',
    tip: 'PrintQR – नए ऑर्डर आने पर नोटिफ़िकेशन मिलेगा'
  }
}
const tx = () => TXT[lang] || TXT.en

function loadLang() {
  try {
    const v = fs.readFileSync(LANG_FILE(), 'utf8').trim()
    if (v === 'en' || v === 'hi') lang = v
  } catch { /* first run: English until the site says otherwise */ }
}

function setupLang() {
  loadLang()
  ipcMain.on('pq:lang', (e, v) => {
    if (!trustedSender(e) || (v !== 'en' && v !== 'hi') || v === lang) return
    lang = v
    try { fs.writeFileSync(LANG_FILE(), v) } catch { /* ignore */ }
    refreshTrayMenu()
    if (tray) tray.setToolTip(tx().tip)
  })
}

/** The site's saved language (printqr-lang), read straight from the page; falls back to the saved one. */
async function pageLang() {
  try {
    const w = BrowserWindow.getAllWindows()[0]
    const v = w ? await w.webContents.executeJavaScript("localStorage.getItem('printqr-lang')", true) : null
    if (v === 'en' || v === 'hi') lang = v
  } catch { /* keep the saved one */ }
  return lang
}

// One window only: opening the app again focuses it.
// ---------------------------------------------------------------------------
// Tray + start with Windows: the dashboard keeps listening for orders in the background.
let quitting = false
let tray = null

function showWindow() {
  const w = BrowserWindow.getAllWindows()[0]
  if (!w) return createWindow()
  if (w.isMinimized()) w.restore()
  ensureOnSite(w)
  w.show()
  w.focus()
}

// ---------------------------------------------------------------------------
// Auto-update of the Windows app itself (the website inside always updates by itself).
// Reads latest.yml from the newest GitHub release, downloads in the background, installs on restart/quit.
let updateReady = false
// v5: the page shows its own update popup (like the Android app): state + events over pq:upd
let upd = { version: '', percent: -1, ready: false }
function sendUpd() {
  for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send('pq:upd', upd) } catch { /* closed */ } }
}

function setupUpdates() {
  ipcMain.handle('pq:updState', (e) => (trustedSender(e) ? { current: app.getVersion(), ...upd } : null))
  ipcMain.handle('pq:updInstall', (e) => {
    if (!trustedSender(e) || !updateReady) return false
    quitting = true
    setImmediate(() => autoUpdater.quitAndInstall(false, true))
    return true
  })
  ipcMain.handle('pq:updCheck', (e) => {
    if (!trustedSender(e) || !app.isPackaged || process.windowsStore) return false
    autoUpdater.checkForUpdates().catch(() => {})
    return true
  })
  // Microsoft Store build: the Store updates the app itself.
  if (!app.isPackaged || process.windowsStore) return
  autoUpdater.on('update-available', (info) => { upd = { version: info.version, percent: 0, ready: false }; sendUpd() })
  autoUpdater.on('download-progress', (p) => { upd = { ...upd, percent: Math.round(p.percent || 0) }; sendUpd() })
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('error', (e) => console.warn('update', e && e.message))
  autoUpdater.on('update-downloaded', async (info) => {
    updateReady = true
    upd = { version: info.version, percent: 100, ready: true }
    sendUpd()
    await pageLang()
    refreshTrayMenu()
    if (Notification.isSupported()) {
      const n = new Notification({
        title: tx().updTitle,
        body: tx().updBody(info.version)
      })
      n.on('click', () => { quitting = true; autoUpdater.quitAndInstall() })
      n.show()
    }
  })
  const check = () => autoUpdater.checkForUpdates().catch(() => {})
  setTimeout(check, 15 * 1000)
  setInterval(check, 60 * 60 * 1000)
}

function refreshTrayMenu() {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: tx().open, click: showWindow },
      ...(updateReady ? [{ label: tx().restart, click: () => { quitting = true; autoUpdater.quitAndInstall() } }] : []),
      {
        label: tx().autostart,
        type: 'checkbox',
        enabled: app.isPackaged,
        checked: app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] })
      },
      { type: 'separator' },
      { label: tx().quit, click: () => { quitting = true; app.quit() } }
    ])
  )
}

function setupTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'))
  if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 })
  tray = new Tray(icon)
  tray.setToolTip(tx().tip)
  refreshTrayMenu()
  tray.on('click', showWindow)
}

// Pop-ups (Razorpay bank pages) get the same rules. Registered once at app level:
// inside createWindow() it was added again every time the tray reopened the window.
// Security audit 2026-12-11: pop-ups and file windows have no address bar, so a window they open may only
// show the allowed sites too; anything else goes to the normal browser. (The main window sets
// its own window-open handler in createWindow(), which replaces this one.)
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (allowedInside(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 1000, height: 800 } }
    openOutside(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (ev, url) => {
    if (!allowedInside(url)) {
      ev.preventDefault()
      openOutside(url)
    }
  })
  contents.on('will-attach-webview', (ev) => ev.preventDefault())
})

// ---------------------------------------------------------------------------
// Google login through the browser (see PROTO above).
function sendAuth(argv) {
  const link = (argv || []).find((a) => typeof a === 'string' && a.toLowerCase().startsWith(PROTO + '://'))
  if (!link) return
  let data
  try {
    const u = new URL(link)
    const code = u.searchParams.get('code') || ''
    const error = u.searchParams.get('error_description') || u.searchParams.get('error') || ''
    if (!code && !error) return
    data = { code: /^[A-Za-z0-9\-_.~]{1,512}$/.test(code) ? code : '', error: error.slice(0, 300) }
  } catch {
    return
  }
  const w = BrowserWindow.getAllWindows()[0]
  if (!w) return
  const go = () => w.webContents.send('pq:auth', data)
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', go)
  else go()
}

function setupAuth() {
  try {
    if (app.isPackaged) app.setAsDefaultProtocolClient(PROTO)
    else app.setAsDefaultProtocolClient(PROTO, process.execPath, [path.resolve(process.argv[1] || '.')])
  } catch { /* ignore */ }
  ipcMain.handle('pq:openAuth', async (e, url) => {
    if (!trustedSender(e)) return false
    try {
      const u = new URL(String(url))
      if (u.protocol !== 'https:' || u.hostname !== AUTH_HOST || !u.pathname.startsWith('/auth/v1/authorize')) return false
      await shell.openExternal(u.toString())
      return true
    } catch {
      return false
    }
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => { showWindow(); sendAuth(argv) })
  app.on('before-quit', () => { quitting = true })
  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('in.receipto.print')
      // Start with Windows: turned on once on first run; after that the tray checkbox decides.
      const flag = path.join(app.getPath('userData'), 'autostart-set')
      if (app.isPackaged && !fs.existsSync(flag)) {
        app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] })
        try { fs.writeFileSync(flag, '1') } catch { /* ignore */ }
      }
    }
    setupPrinting()
    setupLang()
    setupAuth()
    createWindow()
    sendAuth(process.argv)
    setupTray()
    setupUpdates()
  })
  app.on('window-all-closed', () => { if (quitting) app.quit() })
}
