import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

function resolveBuildSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) {
    return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 8)
  }
  try {
    return execSync('git rev-parse --short=8 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return 'local'
  }
}

const buildSha = resolveBuildSha()

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'tiramisu-build-meta',
      transformIndexHtml(html) {
        return html.replace('__BUILD_SHA__', buildSha)
      },
    },
  ],
  define: {
    __TIRAMISU_BUILD_SHA__: JSON.stringify(buildSha),
  },
  build: {
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
  server: {
    host: '127.0.0.1',
  },
})
