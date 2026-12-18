import { defineConfig } from 'vite';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIronTide } from './scripts/build-iron-tide.mjs';

const shapezBundle = path.join(path.dirname(fileURLToPath(import.meta.url)), 'src/games/content/shapez/bundle.js');

// src/ is the site root here for the same reason it is the site root on GitHub
// Pages: the deployed tree and the addressed tree are the same one. The dev
// server only serves that folder; nothing is bundled or published.
const previewHost = 'pv-8f4b3344440b-673c2c53-80ac-46c9-a4dc-c07b7ecb4f05.style.dev';
// Every cloud preview gets its own hostname, so it is passed in at start-up
// instead of being pinned here: PREVIEW_HOSTS=a.style.dev,b.style.dev npm run dev
const extraHosts = (process.env.PREVIEW_HOSTS || '').split(',').map(h => h.trim()).filter(Boolean);

export default defineConfig({
  plugins: [{
    name: 'iron-tide-source-assembly',
    configureServer(server) {
      // Shapez's upstream bundle is a classic script that registers its own
      // window-load bootstrap. Vite's dev transform injects an ESM import into
      // it, which classic script tags reject, so serve this one file untouched.
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== '/games/content/shapez/bundle.js') return next();
        try {
          const body = await readFile(shapezBundle);
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(body);
        } catch (error) { next(error); }
      });
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] !== '/games/content/iron-tide.html') return next();
        try {
          const html = await buildIronTide();
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(html);
        } catch (error) { next(error); }
      });
    }
  }],
  root: 'src',
  base: './',
  server: { host: '0.0.0.0', port: 3000, allowedHosts: [previewHost, ...extraHosts] }
});
