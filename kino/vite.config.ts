import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Clay (the ship's filesystem) takes lowercase names only, so no hashes
const hls = JSON.parse(readFileSync(new URL('./node_modules/hls.js/package.json', import.meta.url), 'utf8')).version;

export default defineConfig({
  base: '/apps/kino/',
  define: { __HLS__: JSON.stringify(hls) },
  plugins: [react()],
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        entryFileNames: 'kino.js',
        chunkFileNames: '[name].js',
        assetFileNames: (a) => `${(a.names?.[0] ?? 'file').toLowerCase().replace('.min.', '.')}`,
        codeSplitting: false,
      },
    },
  },
});
