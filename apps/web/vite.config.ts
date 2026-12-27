import { defineConfig } from 'vite';
import { buildVersion } from '../../tools/build/version.ts';

export default defineConfig({
  server: { port: 5174, strictPort: true },
  // The editor, and the pages about accounts (accounts.ts) and the desktop application.
  build: { rollupOptions: { input: ['index.html', 'signup.html', 'account.html', 'connect.html', 'download.html'] } },
  define: { __HEXSKETCH_VERSION__: JSON.stringify(buildVersion()) },
});
