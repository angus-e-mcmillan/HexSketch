import { defineConfig } from 'vite';
import { buildVersion } from '../../tools/build/version.ts';

/**
 * The window's contents are built like the website's, with two differences
 * Tauri needs: the files are loaded from disk rather than a server, so paths
 * must be relative; and the dev server is fixed, because the Rust side is told
 * where to find it in tauri.conf.json.
 */
export default defineConfig({
  base: './',
  server: { port: 5175, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'safari15' },
  define: { __HEXSKETCH_VERSION__: JSON.stringify(buildVersion()) },
  // The Rust side prints its own errors; Vite's overlay would cover the window.
  clearScreen: false,
});
