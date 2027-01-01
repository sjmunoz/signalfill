import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // three.js is one ~620 kB chunk (160 kB gzipped), loaded on demand by the landing page.
  build: { chunkSizeWarningLimit: 700 },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/robots.txt': 'http://localhost:3001',
      '/sitemap.xml': 'http://localhost:3001',
      '/openapi.json': 'http://localhost:3001',
      '/.well-known': 'http://localhost:3001',
      '/agents.json': 'http://localhost:3001',
      '/llms.txt': 'http://localhost:3001',
      '/pricing.json': 'http://localhost:3001'
    }
  }
});
