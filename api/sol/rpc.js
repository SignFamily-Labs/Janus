// Vercel function: the site's Solana RPC. Forwards to SOL_RPC_URL (set in Vercel's project settings, never in
// the code), or to the public endpoint when it is not set. Checks live in src/sol/rpc-lib.mjs.
import { forwardRpc, originAllowed, upstreamFor, MAX_RPC_BODY } from '../../src/sol/rpc-lib.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  if (!originAllowed(req.headers.origin, req.headers.host)) { res.status(403).json({ error: 'Forbidden' }); return; }
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > MAX_RPC_BODY) { res.status(413).json({ error: 'Too large' }); return; } chunks.push(c); }
  try {
    const out = await forwardRpc(Buffer.concat(chunks).toString('utf8'), { upstream: upstreamFor(process.env, process.env.SOL_NET ?? 'devnet') });
    res.status(out.status).setHeader('content-type', 'application/json').send(out.body);
  } catch (e) {
    console.error('rpc', e.message); // never log the upstream URL: it holds the key
    res.status(502).json({ error: 'RPC unavailable' });
  }
}
