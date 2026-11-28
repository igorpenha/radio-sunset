import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/stream.mp3': 'http://localhost:8000',
      '/status-json.xsl': 'http://localhost:8000',
    },
  },
})