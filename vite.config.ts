import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), crx({ manifest })],
  // Icons are copied by CRXJS from `manifest.config.ts`; disabling Vite's
  // default `public/` copy excludes README-only assets (`public/hero.png`, etc.).
  publicDir: false,
  build: {
    target: 'esnext',
    // Content scripts run in host-page documents where `<link rel="modulepreload">`
    // would resolve against the website origin instead of `chrome-extension://`.
    modulePreload: false,
    rollupOptions: {
      // Keep content-script entry exports so CRXJS can call onExecute().
      preserveEntrySignatures: 'exports-only',
    },
  },
  server: {
    // A stable port keeps content-script HMR reliable during development.
    port: 5173,
    strictPort: true,
  },
});
