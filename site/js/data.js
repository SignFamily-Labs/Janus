// Janus data layer: coins launched through our builder code, their side, and the stock/3x lane on Montra.
import { get } from './common.js';

const SIDE_RE = /Side:\s*(Bull|Bear)/i;
export const BULL_SYMBOLS = ['EQTSLA', 'EQSPCX', 'EQANT', 'wNVDAx', 'wSPYx', 'wQQQx', 'xyz:NVDA3L', 'xyz:ANT3L'];
const CODE = 'janus';

const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

// Plain names for Montra's quote assets (codes like wSPYx mean nothing to most people).
export const QUOTES = {
  HYPE: { name: 'HYPE', group: 'HYPE' },
  KNTQ: { name: 'Kinetiq', group: 'Tokens' }, MONTRA: { name: 'Montra', group: 'Tokens' },
  EQTSLA: { name: 'Tesla', group: 'Stocks' }, EQSPCX: { name: 'SpaceX', group: 'Stocks' }, EQANT: { name: 'Anthropic', group: 'Stocks' },
  wNVDAx: { name: 'Nvidia', group: 'Stocks' }, wSPYx: { name: 'S&P 500', group: 'Stocks' }, wQQQx: { name: 'Nasdaq 100', group: 'Stocks' },
  'xyz:NVDA3L': { name: 'Nvidia 3x', group: '3x long' }, 'xyz:ANT3L': { name: 'Anthropic 3x', group: '3x long' },
};
export const GROUPS = ['HYPE', 'Stocks', '3x long', 'Tokens'];
export const quoteName = (sym) => QUOTES[sym]?.name ?? String(sym ?? '').replace('xyz:', '');
export const quoteGroup = (sym) => QUOTES[sym]?.group ?? 'Tokens';

export const parseSide = (desc) => { const m = SIDE_RE.exec(desc ?? ''); return m ? m[1].toLowerCase() : null; };

// Coins launched with our builder code. Side is read from the description line the launch page writes.
export function janusCoins() {
  return cached('coins', 45000, async () => {
    const list = await get(`/api/builders/${CODE}/launches?limit=100`);
    const detail = await Promise.all((list.launches ?? []).map((l) => get('/api/tokens/' + l.token).catch(() => null)));
    return detail.filter(Boolean).map((d) => ({ ...d, side: parseSide(d.description) }))
      .sort((a, b) => (b.launchedAt ?? 0) - (a.launchedAt ?? 0));
  });
}

// The first coin launched on each side. It stays first, so it is pinned as that side's founder.
export function founders(coins) {
  const out = {};
  for (const side of ['bull', 'bear']) out[side] = coins.filter((c) => c.side === side).sort((a, b) => (a.launchedAt ?? 0) - (b.launchedAt ?? 0))[0] ?? null;
  return out;
}

export function totals(coins) {
  const z = () => ({ count: 0, vol: 0, mcap: 0, holders: 0 });
  const out = { bull: z(), bear: z() };
  for (const c of coins) {
    const s = out[c.side]; if (!s) continue;
    s.count++; s.vol += c.volume24hUsd ?? 0; s.mcap += c.marketCapUsd ?? 0; s.holders += c.holders ?? 0;
  }
  return out;
}

// Share of the bar for the Bull side: by 24h volume, else market cap, else centred.
export function balance(t) {
  for (const [k, label] of [['vol', '24h volume'], ['mcap', 'market cap']]) {
    const sum = t.bull[k] + t.bear[k];
    if (sum > 0) return { share: t.bull[k] / sum, basis: label };
  }
  return { share: 0.5, basis: null };
}

// Stock and 3x-long markets already on Montra (the Bull lane's raw material).
export function stockLane() {
  return cached('lane', 60000, async () => {
    const cfg = await get('/api/config');
    const lanes = cfg.quotes.filter((q) => q.enabled && BULL_SYMBOLS.includes(q.symbol));
    const [stats, ...lists] = await Promise.all([get('/api/stats'), ...lanes.map((q) => get(`/api/tokens?quote=${q.address}&sort=volume&limit=100`))]);
    const quotes = lanes.map((q, i) => ({ symbol: q.symbol, decimals: q.decimals, tokens: lists[i].tokens }));
    let vol = 0, markets = 0;
    const info = Object.fromEntries(lanes.map((q) => [q.symbol, q]));
    for (const q of stats.byQuote ?? []) {
      if (!BULL_SYMBOLS.includes(q.symbol)) continue;
      markets += q.launches ?? 0;
      vol += (Number(BigInt(q.volume24h || '0')) / 10 ** (info[q.symbol]?.decimals ?? 18)) * (q.usd ?? 0);
    }
    const active = quotes.flatMap((q) => q.tokens).filter((t) => (t.volume24hUsd ?? 0) > 0).length;
    return { quotes, vol, markets, active, montraVol: stats.volume24hUsd, launched24h: stats.launched24h };
  });
}
