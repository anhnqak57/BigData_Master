import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  // Môi trường mặc định là node; kiểm thử giao diện tự khai báo `// @vitest-environment jsdom`.
  test: { setupFiles: ['src/test/setup.ts'] },
})
