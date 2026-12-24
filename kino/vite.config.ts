import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Clay (the ship's filesystem) takes lowercase names only, so no hashes
export default defineConfig({
  base: '/apps/kino/',
  plugins: [react()],
  build: {
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        entryFileNames: 'kino.js',
        chunkFileNames: '[name].js',
        assetFileNames: (a) => `${(a.names?.[0] ?? 'file').toLowerCase()}`,
        codeSplitting: false,
      },
    },
  },
});
