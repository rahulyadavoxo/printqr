// Gives the PrintQR website (only print.receipto.in) two small powers inside the Windows app:
// list the printers and print an order file straight to a printer (no browser print dialog).
const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'https:' && location.hostname === 'print.receipto.in') {
  contextBridge.exposeInMainWorld('PQDesktop', {
    version: 5,
    printers: () => ipcRenderer.invoke('pq:printers'),
    print: (job) => ipcRenderer.invoke('pq:print', job),
    // Google login in the normal browser; the code comes back through printqr://auth
    openAuth: (url) => ipcRenderer.invoke('pq:openAuth', String(url)),
    onAuth: (cb) => {
      const h = (_e, d) => { try { cb(d) } catch { /* ignore */ } }
      ipcRenderer.on('pq:auth', h)
      return () => ipcRenderer.removeListener('pq:auth', h)
    },
    // v5: in-app update popup (the page draws it; electron-updater downloads in the background)
    updState: () => ipcRenderer.invoke('pq:updState'),
    updInstall: () => ipcRenderer.invoke('pq:updInstall'),
    updCheck: () => ipcRenderer.invoke('pq:updCheck'),
    onUpd: (cb) => {
      const h = (_e, d) => { try { cb(d) } catch { /* ignore */ } }
      ipcRenderer.on('pq:upd', h)
      return () => ipcRenderer.removeListener('pq:upd', h)
    },
    // Language of the app's own notifications and tray menu (the site's EN / हिं switch).
    setLang: (lang) => ipcRenderer.send('pq:lang', lang === 'hi' ? 'hi' : 'en')
  })
}
