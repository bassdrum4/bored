// Static server for scripts/measure-ppm.mjs: serves `src/` the way GitHub Pages
// does, injecting the same daily adapter and seed the hub puts into a game.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDailyAdapter, dailyDate, seedNumber, seedCode } from '../src/daily.js';
import { nativeHTML } from '../src/games/arcade.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const PORT = Number(process.env.PPM_PORT || 3020);
const HOST = process.env.PPM_HOST || '0.0.0.0';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

const today = dailyDate();
const SEED = '<script>window.__boredSeed=' + JSON.stringify({
  date: today, seed: seedNumber(today), code: seedCode(seedNumber(today))
}) + ';</script>';

http.createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const native = pathname.match(/^\/native\/([a-z0-9-]+)\.html$/);
  if (native) {
    res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' });
    res.end(nativeHTML(native[1]));
    return;
  }
  const file = path.join(ROOT, pathname);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, 'utf8', (error, body) => {
    if (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(); return; }
    const slug = pathname.match(/^\/games\/content\/([a-z0-9-]+)\.html$/)?.[1];
    if (slug) body = SEED + installDailyAdapter(body, slug);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(body);
  });
}).listen(PORT, HOST, () => console.log('ppm server on http://' + HOST + ':' + PORT));
