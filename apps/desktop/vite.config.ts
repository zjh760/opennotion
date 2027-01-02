import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const fixtures = fileURLToPath(new URL('../../fixtures', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@fixtures': fixtures },
  },
  server: {
    host: '127.0.0.1',
    port: 5180,
    // fixtures 在仓库根目录，不在 vite root 里
    fs: { allow: ['.', '../../..'] },
  },
  build: { outDir: 'dist', emptyOutDir: true },
})
