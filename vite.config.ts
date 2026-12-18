import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  base: process.env.PAGES_BASE ?? '/',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
