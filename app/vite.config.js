import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// node_modules is a symlink into ~/.cache and kit's outDir points there too (KIT_OUT_DIR),
// because the project lives on Google Drive, which must not hold deps or build caches.
export default defineConfig({
  plugins: [sveltekit()],
  // Accounts (config.js ACCOUNTS_API = '/api'): in dev, /api goes to the local
  // accounts backend: `wrangler dev` of games-accounts or the in-memory mock
  // `node tools/acct_mock.mjs`, both on :8787. Same-origin for the page, so the
  // session cookie works exactly as on imangulov.uk.
  server: {
    proxy: { '/api': 'http://127.0.0.1:8787' }
  }
});
