// Vercel function: the home page's Solana market feed, cached at the edge for a minute.
import { buildMarket, getJson } from '../../src/sol/market-lib.mjs';

export default async function handler(req, res) {
  try {
    const data = await buildMarket(getJson);
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=900');
    res.status(200).json(data);
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: 'Market data unavailable' });
  }
}
