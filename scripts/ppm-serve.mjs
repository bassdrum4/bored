// Static server for scripts/measure-ppm.mjs: serves `src/` the way GitHub Pages
// does, injecting the same snapshot adapter and seed the hub puts into a game.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dailyDate, seedNumber, seedCode } from '../src/daily.js';
import { installSnapshotAdapter } from '../src/hub/snapshot-adapters.js';
import { nativeHTML } from '../src/games/arcade.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', 'src');
const OUT = path.resolve(HERE, '..', 'measurements', 'ppm-bench.json');
const PORT = Number(process.env.PPM_PORT || 3020);
const HOST = process.env.PPM_HOST || '0.0.0.0';

const TYPES = {
  '.html': 'text/html; charset=utf-8',   '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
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
  // The bench: one page that plays several games at once in same-origin frames.
  if (req.method === 'POST' && pathname === '/__ppm') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const row = JSON.parse(body);
        const rows = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
        rows.push(row);
        fs.mkdirSync(path.dirname(OUT), { recursive: true });
        fs.writeFileSync(OUT, JSON.stringify(rows, null, 2));
      } catch {}
      res.writeHead(204).end();
    });
    return;
  }
  if (pathname === '/bench' || pathname === '/bench.js' || pathname === '/ppm-drivers.mjs') {
    const file = pathname === '/bench' ? path.join(HERE, 'ppm-bench.html') : path.join(HERE, pathname.slice(1).replace('bench.js', 'ppm-bench.js'));
    fs.readFile(file, 'utf8', (error, body) => {
      if (error) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'text/plain', 'Cache-Control': 'no-store' });
      res.end(body);
    });
    return;
  }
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
    if (slug) body = SEED + installSnapshotAdapter(body, slug);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(body);
  });
}).listen(PORT, HOST, () => console.log('ppm server on http://' + HOST + ':' + PORT));
