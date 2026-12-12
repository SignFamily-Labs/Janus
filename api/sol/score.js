// Vercel function: the Bull vs Bear scoreboard (last 24 hours of trading on each side), cached at the edge for a
// minute. Reads the chain through SOL_RPC_URL, which stays on the server.
import { scoreNow } from '../../src/sol/score-server.mjs';

export default async function handler(req, res) {
  try {
    const data = await scoreNow();
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.status(200).json(data);
  } catch (e) {
    console.error('score', e.message); // never log the RPC URL: it holds the key
    res.status(502).json({ error: 'Scoreboard unavailable' });
  }
}
