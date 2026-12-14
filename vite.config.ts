/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
const osemProxy = {
  // openSenseMap doesn't allow other websites to read its answers (src/core/osemAccess.ts).
  '/osem-api': {
    target: 'https://api.opensensemap.org',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/osem-api/, ''),
  },
}

export default defineConfig({
  plugins: [react()],
  server: { proxy: osemProxy },
  preview: { proxy: osemProxy },
  // Pyodide loads its own files at runtime; pre-bundling it makes Vite reload
  // the page on the first Python run, which kills the worker.
  optimizeDeps: { exclude: ['pyodide'] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
