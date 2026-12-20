import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Same PORT as the dev API server (default 3001; port 3000 is often taken locally). `PORT=3002 npm run dev` moves both.
const apiPort = process.env.PORT ?? '3001';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    // Next to the server's compiled output (dist/server, dist/shared); the server serves it.
    outDir: '../dist/web',
    emptyOutDir: true,
    // Strict CSP (script-src 'self'): no inline preload polyfill, no data: URIs for assets.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  // Pre-bundle every React entry up front: a mid-session re-optimization would give the page two React
  // copies (old and new ?v= hashes) if the HMR socket can't deliver the reload — « Invalid hook call ».
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  },
  server: {
    port: 5173,
    strictPort: true,
    // '/api/' with the slash: a bare '/api' prefix would also proxy the front's own /api.ts module.
    proxy: { '/api/': { target: `http://localhost:${apiPort}` } },
  },
});
