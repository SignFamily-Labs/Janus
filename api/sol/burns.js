// Vercel function: the public buyback & burn books, read from chain, cached at the edge for a minute.
export default async function handler(req, res) {
  try {
    const { burnsNow } = await import('../_gen/server.mjs'); // built by npm run build
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.status(200).json(await burnsNow());
  } catch (e) {
    const reason = /^[A-Z_0-9]{3,40}$/.test(String(e?.code ?? '')) ? e.code : e?.name === 'SyntaxError' ? 'SYNTAX' : 'READ_FAILED';
    console.error('burns', reason, e?.name);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'Books unavailable', reason });
  }
}
