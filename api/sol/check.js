// Vercel function: one coin's launch check (setup, schedule, bot activity), read from chain, cached at the edge for 30 s.
export default async function handler(req, res) {
  try {
    const { checkNow } = await import('../_gen/server.mjs'); // built by npm run build
    const mint = String(req.query?.mint ?? '');
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=120');
    res.status(200).json(await checkNow(mint));
  } catch (e) {
    if (e?.code === 'NOT_JANUS') { res.setHeader('Cache-Control', 'no-store'); res.status(400).json({ error: 'Not a Solana address' }); return; }
    // No error text: it could carry the RPC address.
    const reason = /^[A-Z_0-9]{3,40}$/.test(String(e?.code ?? '')) ? e.code : e?.name === 'SyntaxError' ? 'SYNTAX' : 'READ_FAILED';
    console.error('check', reason, e?.name);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'Check unavailable', reason });
  }
}
