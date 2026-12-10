// Solana market feed for the home page: SOL price, chain stats, total launchpad volume (no names: Janus never
// names other launchpads),
// trending coins (Jupiter), boosted coins (DexScreener), fresh launches and tokenized stocks.
// Every source is public and keyless. One failed source leaves its section empty; the rest still ship.
import xs from './xstocks.json' with { type: 'json' };

export const XSTOCKS = xs.stocks.map(([sym, name, mint]) => ({ sym, name, mint }));
const SOL = 'So11111111111111111111111111111111111111112';
const JUP = 'https://lite-api.jup.ag';
const DEX = 'https://api.dexscreener.com';
const LLAMA = 'https://api.llama.fi';
// Stablecoins, SOL wrappers and LSTs never count as "trending coins".
const SKIP = /^(USDC|USDT|USDS|PYUSD|USDG|USD1|SOL|WSOL|JITOSOL|MSOL|BSOL|JUPSOL|INF|BNSOL|DSOL|HSOL|CBBTC|WBTC|ZBTC|WETH)$/i;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
const isStock = (t) => /xStock$/i.test(t.name ?? '') && String(t.id ?? '').startsWith('Xs');
const isRwa = (t) => isStock(t) || (t.tags ?? []).some((g) => g === 'stocks' || g === 'rwa');
// Slurs and worse never reach the home page, whatever the market is trading.
const UGLY = /n[i1!]gg|f[a@]gg?[o0]t|r[e3]t[a@]rd|k[i1]k[e3]\b|ch[i1]nk|sp[i1]c\b|tr[a@]nn|h[i1]tl[e3]r|n[a@]z[i1]|rap[e3]|p[e3]d[o0]/i;
const clean = (t) => !UGLY.test(`${t.symbol ?? ''} ${t.name ?? ''}`);
const vol24 = (t) => (num(t.stats24h?.buyVolume) ?? 0) + (num(t.stats24h?.sellVolume) ?? 0);

// One Jupiter token as the site shows it.
export function jupToken(t) {
  return {
    mint: t.id, symbol: String(t.symbol ?? '').slice(0, 16), name: String(t.name ?? '').slice(0, 48), icon: https(t.icon),
    price: num(t.usdPrice), mcap: num(t.mcap), vol24h: vol24(t),
    change1h: num(t.stats1h?.priceChange), change24h: num(t.stats24h?.priceChange),
    holders: num(t.holderCount),
    createdAt: t.firstPool?.createdAt ?? t.createdAt ?? null, organic: t.organicScoreLabel ?? null,
  };
}

export const trendingFrom = (list, n = 12) =>
  (Array.isArray(list) ? list : []).filter((t) => !isRwa(t) && clean(t) && !SKIP.test(t.symbol ?? '') && t.icon && num(t.mcap) > 0).slice(0, n).map(jupToken);

// Fallback when Jupiter is busy: GeckoTerminal's trending Solana pools.
export function geckoTrending(r, n = 12) {
  const toks = new Map((r?.included ?? []).filter((x) => x.type === 'token').map((x) => [x.id, x.attributes]));
  const seen = new Set(), out = [];
  for (const p of r?.data ?? []) {
    const a = p.attributes ?? {}, t = toks.get(p.relationships?.base_token?.data?.id);
    if (!t || seen.has(t.address) || SKIP.test(t.symbol ?? '') || !clean(t) || /xStock|Backpack Securities/i.test(t.name ?? '')) continue;
    seen.add(t.address);
    out.push({ mint: t.address, symbol: String(t.symbol ?? '').slice(0, 16), name: String(t.name ?? '').slice(0, 48), icon: https(t.image_url),
      price: num(a.base_token_price_usd), mcap: num(a.market_cap_usd ?? a.fdv_usd), vol24h: num(a.volume_usd?.h24) ?? 0,
      change1h: num(a.price_change_percentage?.h1), change24h: num(a.price_change_percentage?.h24), holders: null, createdAt: a.pool_created_at ?? null });
    if (out.length >= n) break;
  }
  return out;
}

// Fresh launches worth showing: has an image and at least a few holders.
export const freshFrom = (list, n = 10) =>
  (Array.isArray(list) ? list : []).filter((t) => t.icon && (num(t.holderCount) ?? 0) >= 3 && !isRwa(t) && clean(t)).slice(0, n).map(jupToken);

export function stocksFrom(list, n = 24) {
  const rows = (Array.isArray(list) ? list : []).filter(isStock).map(jupToken);
  rows.sort((a, b) => b.vol24h - a.vol24h);
  return rows.slice(0, n).map((r) => ({ ...r, symbol: r.symbol, name: r.name.replace(/ xStock$/i, '') }));
}

// DexScreener: top boosted Solana tokens, priced from their most liquid pair.
export function boostedFrom(boosts, pairs, n = 10) {
  const best = new Map();
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const a = p?.baseToken?.address; if (!a) continue;
    const cur = best.get(a); if (!cur || (num(p.liquidity?.usd) ?? 0) > (num(cur.liquidity?.usd) ?? 0)) best.set(a, p);
  }
  const out = [];
  for (const b of Array.isArray(boosts) ? boosts : []) {
    if (b.chainId !== 'solana') continue;
    const p = best.get(b.tokenAddress); if (!p || !clean(p.baseToken)) continue;
    out.push({
      mint: b.tokenAddress, symbol: String(p.baseToken.symbol ?? '').slice(0, 16), name: String(p.baseToken.name ?? '').slice(0, 48),
      icon: https(p.info?.imageUrl) ?? null, price: num(p.priceUsd), mcap: num(p.marketCap ?? p.fdv),
      vol24h: num(p.volume?.h24) ?? 0, change1h: num(p.priceChange?.h1), change24h: num(p.priceChange?.h24),
      url: https(p.url), boosts: num(b.totalAmount),
    });
    if (out.length >= n) break;
  }
  return out;
}

// All Solana launchpads together, as one number: 24h volume and its change on the day before.
export function launchpadsFrom(overview) {
  const ps = (overview?.protocols ?? []).filter((p) => p.category === 'Launchpad' && num(p.total24h) > 0);
  if (!ps.length) return null;
  const now = ps.reduce((n, p) => n + num(p.total24h), 0), prev = ps.reduce((n, p) => n + (num(p.total48hto24h) ?? 0), 0);
  return { vol24h: now, change1d: prev > 0 ? (now / prev - 1) * 100 : null };
}

// Pull everything. get(url) returns parsed JSON or throws.
export async function buildMarket(get) {
  const safe = (p) => p.catch(() => null);
  const chunks = []; for (let i = 0; i < XSTOCKS.length; i += 100) chunks.push(XSTOCKS.slice(i, i + 100).map((s) => s.mint).join(','));
  const [price, trend, recent, boosts, llama, chains, ...stockParts] = await Promise.all([
    safe(get(`${JUP}/price/v3?ids=${SOL}`)),
    safe(get(`${JUP}/tokens/v2/toptrending/1h?limit=80`)),
    safe(get(`${JUP}/tokens/v2/recent`)),
    safe(get(`${DEX}/token-boosts/top/v1`)),
    safe(get(`${LLAMA}/overview/dexs/solana?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`)),
    safe(get(`${LLAMA}/v2/chains`)),
    ...chunks.map((c) => safe(get(`${JUP}/tokens/v2/search?query=${c}`))),
  ]);
  const solBoosts = (Array.isArray(boosts) ? boosts : []).filter((b) => b.chainId === 'solana').slice(0, 20);
  const pairs = solBoosts.length ? await safe(get(`${DEX}/tokens/v1/solana/${solBoosts.map((b) => b.tokenAddress).join(',')}`)) : null;
  let trending = trendingFrom(trend);
  if (trending.length < 6) trending = geckoTrending(await safe(get('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?include=base_token&duration=1h')));
  const sp = price?.[SOL];
  const chain = Array.isArray(chains) ? chains.find((c) => c.name === 'Solana') : null;
  return {
    at: Date.now(),
    sol: sp ? { price: num(sp.usdPrice), change24h: num(sp.priceChange24h) } : null,
    chain: { tvl: num(chain?.tvl), dexVol24h: num(llama?.total24h), dexChange1d: num(llama?.change_1d) },
    launchpads: launchpadsFrom(llama),
    trending,
    boosted: boostedFrom(solBoosts, pairs),
    fresh: freshFrom(recent),
    stocks: stocksFrom(stockParts.flat().filter(Boolean)),
    stockCount: XSTOCKS.length,
  };
}

export async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
