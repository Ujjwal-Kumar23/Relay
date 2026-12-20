import { execFileSync } from 'node:child_process'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  define: {
    'import.meta.env.RELAY_REVISION': JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
      (() => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim() } catch { return process.env.VITE_RELAY_VERSION || 'Local build' } })()),
  },
  plugins: [tailwindcss()],
  esbuild: { jsx: 'automatic' },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:4000',
      '/socket.io': { target: 'http://127.0.0.1:4000', ws: true },
    },
  },
})
