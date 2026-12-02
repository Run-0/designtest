import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: resolve(HERE, 'frontend'),
  base: '/',
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:4173',
      '/connect.html': 'http://127.0.0.1:4173',
      '/connect.js': 'http://127.0.0.1:4173',
      '/ai-connection.js': 'http://127.0.0.1:4173',
      '/styles.css': 'http://127.0.0.1:4173',
    },
  },
  build: {
    outDir: resolve(HERE, 'dist'),
    emptyOutDir: true,
    assetsDir: 'assets',
  },
});
