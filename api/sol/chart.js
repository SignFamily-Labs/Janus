// Vercel function: a Janus coin's trade history for its price chart, cached at the edge for 15 seconds.
// Reads the chain through SOL_RPC_URL, which stays on the server. Same loading and error rules as score.js.
export default async function handler(req, res) {
  try {
    const { chartNow } = await import('../_gen/server.mjs'); // built by npm run build
    const mint = new URL(req.url, 'http://x').searchParams.get('mint') ?? '';
    const data = await chartNow(mint);
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=120');
    res.status(200).json(data);
  } catch (e) {
    if (e?.code === 'NOT_JANUS') { res.setHeader('Cache-Control', 'public, s-maxage=300'); res.status(404).json({ error: 'Not a Janus coin' }); return; }
    const reason = /^[A-Z_0-9]{3,40}$/.test(String(e?.code ?? '')) ? e.code : e?.name === 'SyntaxError' ? 'SYNTAX' : 'READ_FAILED';
    console.error('chart', reason, e?.name);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'Chart unavailable', reason });
  }
}
