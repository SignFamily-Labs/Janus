// Dev server: serves site/ and proxies /montra-api/* to Montra's API, because its upload endpoints send no CORS headers.
// On Netlify the same job is done by the redirect rule in netlify.toml.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareUpload, MAX_BODY } from '../src/sol/upload-lib.mjs';
import { buildMarket, getJson } from '../src/sol/market-lib.mjs';
import { forwardRpc, originAllowed, upstreamFor, MAX_RPC_BODY } from '../src/sol/rpc-lib.mjs';
import { scoreNow, chartNow, burnsNow, checkNow } from '../src/sol/server.mjs';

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

// Local stand-in for Vercel Blob (api/sol/upload.js): same checks, files go under site/dev-uploads/.
async function solUpload(req, res) {
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_BODY) { res.writeHead(413).end('too large'); return; } chunks.push(c); }
  let up;
  try { up = prepareUpload(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
  catch (e) { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.message })); return; }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const dir = path.join(root, 'dev-uploads');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${id}.${up.ext}`), up.bytes);
  const base = `http://${req.headers.host}`;
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ ...up.meta, image: `${base}/dev-uploads/${id}.${up.ext}` }));
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ uri: `${base}/dev-uploads/${id}.json` }));
}

let market = null; // same one-minute cache as Vercel's edge

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/montra-api/')) return await proxy(req, res, url.pathname.slice('/montra-api'.length));
    if (url.pathname === '/api/sol/upload') return await solUpload(req, res);
    if (url.pathname === '/api/sol/rpc') { // same checks as api/sol/rpc.js; SOL_RPC_URL from the shell, else public
      if (req.method !== 'POST' || !originAllowed(req.headers.origin, req.headers.host)) { res.writeHead(403).end('forbidden'); return; }
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_RPC_BODY) { res.writeHead(413).end('too large'); return; } chunks.push(c); }
      const out = await forwardRpc(Buffer.concat(chunks).toString('utf8'), { upstream: upstreamFor(process.env, process.env.SOL_NET ?? 'devnet') });
      if (out.status === 403) console.warn('rpc refused:', out.body);
      res.writeHead(out.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(out.body); return;
    }
    if (url.pathname === '/api/sol/chart') {
      try { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await chartNow(url.searchParams.get('mint') ?? ''))); }
      catch (e) { res.writeHead(e.code === 'NOT_JANUS' ? 404 : 502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e.message })); }
      return;
    }
    if (url.pathname === '/api/sol/burns') { try { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await burnsNow())); } catch (e) { console.error(e); res.writeHead(502, { 'content-type': 'application/json' }).end('{"error":"Books unavailable"}'); } return; }
    if (url.pathname === '/api/sol/check') {
      try { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await checkNow(url.searchParams.get('mint') ?? ''))); }
      catch (e) { console.error(e); res.writeHead(e.code === 'NOT_JANUS' ? 400 : 502, { 'content-type': 'application/json' }).end('{"error":"Check unavailable"}'); }
      return;
    }
    if (url.pathname === '/api/sol/score') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await scoreNow())); return; }
    if (url.pathname === '/api/sol/market') { const now = Date.now(); if (!market || now - market.at > 60_000) market = { at: now, body: JSON.stringify(await buildMarket(getJson)) }; res.writeHead(200, { 'content-type': 'application/json' }).end(market.body); return; }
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
