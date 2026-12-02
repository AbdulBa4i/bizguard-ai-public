import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: process.env.BIZGUARD_API_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
      }
    }
  }
});
