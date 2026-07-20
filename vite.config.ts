import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: Number(process.env.VITE_DEV_PORT || 5178),
    strictPort: true,
    allowedHosts: ['qimaodeMacBook-Air.local'],
    proxy: {
      '/api': process.env.VITE_API_TARGET || 'http://localhost:3108',
    },
  },
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
  },
});
