import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// clipvault (or `vidlib <folder>` today) listens on 8642.
const BACKEND = 'http://127.0.0.1:8642'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    proxy: {
      '/api': {
        target: BACKEND,
        // The server refuses any Host or Origin that is not its own (DNS-rebinding and
        // cross-site defence), so the dev proxy has to present itself as the backend.
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            if (proxyReq.getHeader('origin')) proxyReq.setHeader('origin', BACKEND)
          })
        },
      },
    },
  },
  // The built app is package data: the server serves it from src/clipvault/data/app/.
  build: {
    outDir: '../src/clipvault/data/app',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // Routes are lazy chunks (router.tsx); the libraries every page shares are split by
        // family so none passes Vite's 500 kB warning and a code change doesn't re-download them.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
            { name: 'base-ui', test: /node_modules[\\/]@base-ui[\\/]/, priority: 20 },
            { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
})
