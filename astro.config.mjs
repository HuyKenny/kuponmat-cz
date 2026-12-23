import { defineConfig } from 'astro/config';

// KM_OUT / KM_CACHE let several builds run side by side (one per route family while porting).
export default defineConfig({
  site: 'https://kuponmat.cz',
  output: 'static',
  trailingSlash: 'always',
  compressHTML: false,
  outDir: process.env.KM_OUT || './dist',
  cacheDir: process.env.KM_CACHE || './node_modules/.astro',
  build: { format: 'directory', concurrency: 2, inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0 }, cacheDir: (process.env.KM_CACHE || './node_modules/.astro') + '/vite' },
});
