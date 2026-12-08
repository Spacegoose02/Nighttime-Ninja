/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/**
 * Writes precache.json: every script and style of this build, so the service worker can keep the whole app on the device
 * at install, including pages that load on demand (Settings, Import...). Without it, a page never opened online won't open
 * offline. Fonts other than woff2 and the barcode scanner's engine are left out: browsers that matter use woff2, and
 * scanning needs the network to look products up anyway.
 */
function precacheList(): Plugin {
  return {
    name: 'nn-precache-list',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => /\.(js|css|woff2)$/.test(f) && !/zxing/.test(f))
        .map((f) => `/${f}`)
        .sort();
      this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify(files) });
    },
  };
}

export default defineConfig({
  plugins: [react(), precacheList()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': 'http://localhost:8080',
      '/uploads': 'http://localhost:8080',
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: { environment: 'jsdom', setupFiles: ['src/test/setup.ts'] },
});
