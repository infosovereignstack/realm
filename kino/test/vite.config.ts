// npx vite --config test/vite.config.ts, then /apps/kino/?ship=~bus, ?ship=~nec, …
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/apps/kino/',
  define: { __HLS__: '"test"' },
  plugins: [react()],
  resolve: { alias: [{ find: './ship', replacement: fileURLToPath(new URL('./ship.ts', import.meta.url)) }] },
  server: { port: 5199, strictPort: true },
});
