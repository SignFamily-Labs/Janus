// Vercel function: the Bull vs Bear scoreboard (last 24 hours of trading on each side), cached at the edge for a
// minute. Reads the chain through SOL_RPC_URL, which stays on the server. The code loads inside the try, so a
// failure answers 502 with a short reason code (never the error text, which could carry the RPC URL).
export default async function handler(req, res) {
  try {
    const { scoreNow } = await import('../../src/sol/score-server.mjs');
    const data = await scoreNow();
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.status(200).json(data);
  } catch (e) {
    const reason = /^[A-Z_0-9]{3,40}$/.test(String(e?.code ?? '')) ? e.code : e?.name === 'SyntaxError' ? 'SYNTAX' : 'READ_FAILED';
    console.error('score', reason, e?.name);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: 'Scoreboard unavailable', reason });
  }
}
