// Dev server: serves site/ and proxies /montra-api/* to Montra's API, because its upload endpoints send no CORS headers.
// On Netlify the same job is done by the redirect rule in netlify.toml.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const API = 'https://api.montramarkets.xyz';
const port = Number(process.argv[2] ?? 4177);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const ALLOWED = new Set(['/api/metadata/image', '/api/metadata']);

async function proxy(req, res, upstreamPath) {
  if (!ALLOWED.has(upstreamPath) || req.method !== 'POST') { res.writeHead(403).end('forbidden'); return; }
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 3 * 1024 * 1024) { res.writeHead(413).end('too large'); return; } chunks.push(c); }
  const r = await fetch(API + upstreamPath, { method: 'POST', headers: { 'content-type': req.headers['content-type'] ?? 'application/octet-stream' }, body: Buffer.concat(chunks) });
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' });
  res.end(Buffer.from(await r.arrayBuffer()));
}

// Devnet-only stand-in for metadata storage: saves the image and JSON under site/dev-uploads/.
// Mainnet needs real storage (an open decision: IPFS pinning or Vercel Blob).
async function solUpload(req, res, url) {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 3 * 1024 * 1024) { res.writeHead(413).end('too large'); return; } chunks.push(c); }
  const { image, meta } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const m = /^data:image\/(png|jpeg|webp|gif);base64,(.+)$/.exec(image ?? '');
  if (!m || !meta?.name) { res.writeHead(400).end('bad upload'); return; }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const dir = path.join(root, 'dev-uploads');
  await fs.mkdir(dir, { recursive: true });
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  await fs.writeFile(path.join(dir, `${id}.${ext}`), Buffer.from(m[2], 'base64'));
  const base = `http://${req.headers.host}`;
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ ...meta, image: `${base}/dev-uploads/${id}.${ext}` }));
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ uri: `${base}/dev-uploads/${id}.json` }));
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/montra-api/')) return await proxy(req, res, url.pathname.slice('/montra-api'.length));
    if (url.pathname === '/api/sol/upload') return await solUpload(req, res, url);
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (!path.extname(p)) p += '.html'; // clean links: /launch serves launch.html, as on Vercel
    const file = path.join(root, p);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end('forbidden'); return; }
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 502, { 'content-type': 'text/plain' }).end(e.code === 'ENOENT' ? 'not found' : 'upstream error');
  }
}).listen(port, () => console.log(`Janus dev on http://localhost:${port}`));
