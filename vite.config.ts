import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// BASE_PATH is set by the GitHub Pages workflow (e.g. "/printqr/"). Locally it is "/".
const base = process.env.BASE_PATH || '/'

export default defineConfig({
  base,
  build: { target: 'es2022' },
  // Build time (IST) shown under Settings, so a new deploy is easy to recognise
  define: { __BUILD__: JSON.stringify(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ')) },
  plugins: [
    react(),
    VitePWA({
      // 'prompt': a new deploy is offered with an Update banner (src/lib/pwa.ts), checked every minute
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icon.svg', 'logo.svg', 'favicon.ico', 'apple-touch-icon.png'],
      manifest: {
        name: 'Print by Receipto – Scan, upload, print',
        short_name: 'Print',
        description: 'QR file upload and print queue for cyber cafes',
        theme_color: '#0b1210',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: base + 'dashboard',
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,mjs}'],
        globIgnores: ['guides/**'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // Path routes (/s/shop, /dashboard) open the cached app shell; real files (sitemap.xml, robots.txt, ads.txt) don't
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/desktop-auth/, /^\/guides/, /^\/rest\//, /^\/storage\//, /\/[^/?]+\.[a-z0-9]+$/i]
      }
    })
  ]
})
