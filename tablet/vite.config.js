import { defineConfig } from 'vite'

// Läuft unter https://jarvis-pi.tailbbb2af.ts.net/jimmy/tablet/ auf einem Fire HD 10 (2017):
// Android 5.1, Chromium-WebView 84. Deshalb JS und CSS auf chrome84 herunterbrechen.
export default defineConfig({
  base: './',
  build: { target: ['chrome84', 'es2019'], cssTarget: 'chrome84', assetsInlineLimit: 0 },
  server: { proxy: { '/api': { target: 'https://jarvis-pi.tailbbb2af.ts.net/jimmy', changeOrigin: true } } },
})
