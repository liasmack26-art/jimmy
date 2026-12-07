import { defineConfig } from 'vite'

// Relative Pfade: läuft unter https://jarvis-pi.tailbbb2af.ts.net/jimmy/quest/
// Dev: API über den Pi (vite proxy), die App sucht sie unter ../api/ → /api/
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 6000 },
  server: { proxy: { '/api': { target: 'https://jarvis-pi.tailbbb2af.ts.net/jimmy', changeOrigin: true } } },
})
