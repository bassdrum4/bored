import { defineConfig } from 'vite';
import { buildIronTide } from './scripts/build-iron-tide.mjs';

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
