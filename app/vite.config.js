import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// node_modules is a symlink into ~/.cache and kit's outDir points there too (KIT_OUT_DIR),
// because the project lives on Google Drive, which must not hold deps or build caches.
export default defineConfig({
  plugins: [sveltekit()]
});
