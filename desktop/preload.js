// Gives the PrintQR website (only print.receipto.in) two small powers inside the Windows app:
// list the printers and print an order file straight to a printer (no browser print dialog).
const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'https:' && location.hostname === 'print.receipto.in') {
  contextBridge.exposeInMainWorld('PQDesktop', {
    version: 4,
    printers: () => ipcRenderer.invoke('pq:printers'),
    print: (job) => ipcRenderer.invoke('pq:print', job),
    // Google login in the normal browser; the code comes back through printqr://auth
    openAuth: (url) => ipcRenderer.invoke('pq:openAuth', String(url)),
    onAuth: (cb) => {
      const h = (_e, d) => { try { cb(d) } catch { /* ignore */ } }
      ipcRenderer.on('pq:auth', h)
      return () => ipcRenderer.removeListener('pq:auth', h)
    },
    // Language of the app's own notifications and tray menu (the site's EN / हिं switch).
    setLang: (lang) => ipcRenderer.send('pq:lang', lang === 'hi' ? 'hi' : 'en')
  })
}
