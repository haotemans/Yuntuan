// @ts-check
import { defineConfig } from 'vite'

export default defineConfig({
  tsconfig: './src/tsconfig.json',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // NSH publishes this ES module as host.<digest>.js at the site root.
  // Keep the public createHost export and the host assets separate from NSH's.
  build: {
    outDir: 'dist',
    manifest: true,
    assetsDir: 'panel',
    cssCodeSplit: false,
    rolldownOptions: {
      input: 'src/host.jsx',
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'host.js' },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4176,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:8085',
      '/healthz': 'http://127.0.0.1:8085',
      '/ws': { target: 'ws://127.0.0.1:8085', ws: true },
    },
  },
})
