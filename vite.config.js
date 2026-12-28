import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  define: {
    'import.meta.env.VITE_PREVIEW_NO_LOGIN': JSON.stringify(process.env.VERCEL_ENV === 'preview'),
    'import.meta.env.VITE_PREVIEW': JSON.stringify(process.env.VERCEL ? '1' : '0'),
  },
  plugins: [react()],
  server: {
    proxy: {
      '^/(api|v1|admin/session)(/|$)': {
        target: 'http://127.0.0.1:4380',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (request) => request.removeHeader('origin'))
        },
      },
    },
  },
})
