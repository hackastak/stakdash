import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In dev, Vite serves the SPA on :5173 and proxies /api to the Node backend on :7373.
// In production, `vite build` emits to dist/ and the Node server serves it.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:7373',
    },
  },
  build: {
    outDir: 'dist',
  },
})
