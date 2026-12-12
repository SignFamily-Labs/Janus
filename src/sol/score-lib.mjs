// Bull vs Bear scoreboard: each side's trading over the last 24 hours, from the coins' own trade records.
// No indexer: the server reads the last day of each coin's transactions, and the result is cached for a minute.
import { parseTrade } from './trades-lib.mjs';
import { tradeEventsFor } from './trade-events.mjs';
import { loadJanusCoins } from './coins-lib.mjs';
import { parsedTxs } from './txs.mjs';

export const DAY = 24 * 3600 * 1000;

// Pure: add up each side, in SOL. coins: [{ mint, symbol, name, image, side, mcap, graduated, decimals?, rate? }]:
// a stock-paired coin carries its pair's decimals (8) and rate (SOL per share; null while it has no price, and then
// its trades and market cap sit out). trades: [{ mint, side: 'buy'|'sell', sol: bigint in the pair's smallest unit,
// trader, time }], already limited to the window.
export function tallySides(coins, trades) {
  const blank = () => ({ coins: 0, graduated: 0, mcap: 0, volume: 0, buys: 0, sells: 0, netIn: 0, traders: 0, top: null });
  const out = { bull: blank(), bear: blank() };
  const sideOf = new Map();
  for (const c of coins) {
    const s = out[c.side]; if (!s) continue;
    sideOf.set(c.mint, c);
    s.coins++; s.mcap += (c.mcapSol ?? (c.rate === null ? 0 : (c.mcap || 0) * (c.rate ?? 1))) || 0; if (c.graduated) s.graduated++;
  }
  const people = { bull: new Set(), bear: new Set() }, perCoin = new Map();
  for (const t of trades) {
    const c = sideOf.get(t.mint); if (!c || c.rate === null) continue;
    const s = out[c.side], sol = (Number(t.sol) / 10 ** (c.decimals ?? 9)) * (c.rate ?? 1);
    s.volume += sol;
    if (t.side === 'buy') { s.buys++; s.netIn += sol; } else { s.sells++; s.netIn -= sol; }
    people[c.side].add(t.trader);
    perCoin.set(t.mint, (perCoin.get(t.mint) ?? 0) + sol);
  }
  for (const side of ['bull', 'bear']) {
    out[side].traders = people[side].size;
    let best = null;
    for (const [mint, vol] of perCoin) { const c = sideOf.get(mint); if (c.side === side && (!best || vol > best.volume)) best = { mint, symbol: c.symbol, name: c.name, image: c.image ?? null, volume: vol }; }
    out[side].top = best;
  }
  // The lead goes to the side that traded more SOL. Within 1% counts as level.
  const b = out.bull.volume, r = out.bear.volume, hi = Math.max(b, r);
  const lead = hi === 0 || Math.abs(b - r) / hi < 0.01 ? null : b > r ? 'bull' : 'bear';
  return { sides: out, lead };
}

// Run fn over items, at most n at a time (the free RPC plan allows about 10 requests a second).
export async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

// Signatures on an address back to `since`, newest first (pages of 100, at most 10 pages). With `all`, returns
// { sigs, first, complete }: first is the oldest transaction's time, complete is false when the cap cut it short.
export async function sigsSince(conn, address, since, { all = false } = {}) {
  const out = []; let before, first = null, complete = false;
  for (let page = 0; page < 10; page++) {
    const got = await conn.getSignaturesForAddress(address, { limit: 100, before }, 'confirmed');
    for (const s of got) if ((s.blockTime ?? 0) * 1000 >= since && !s.err) out.push(s.signature);
    if (got.length) first = (got.at(-1).blockTime ?? 0) * 1000;
    if (got.length < 100) { complete = true; break; }
    if ((got.at(-1).blockTime ?? 0) * 1000 < since) break;
    before = got.at(-1).signature;
  }
  return all ? { sigs: out, first, complete } : out;
}

// Parsed transactions for a list of signatures, 20 to a request, kept by a warm server (they are final).
export async function readTxs(conn, sigs) {
  const todo = sigs.filter((s) => !seen.has(s));
  for (let i = 0; i < todo.length; i += 20) {
    const batch = todo.slice(i, i + 20);
    const txs = await parsedTxs(conn, batch);
    batch.forEach((s, j) => { if (txs[j]) seen.set(s, txs[j]); });
  }
  if (seen.size > SEEN_MAX) for (const k of [...seen.keys()].slice(0, seen.size - SEEN_MAX)) seen.delete(k);
  return sigs.map((s) => seen.get(s) ?? null);
}

// Parsed transactions are final once confirmed, so a warm server keeps the ones it has read.
const seen = new Map();
const SEEN_MAX = 20_000;

// Every trade in the given coins from `since` to `until` (ms), as parseTrade gives them plus the coin's mint. Reads
// at most 1,000 transactions per curve or pool, newest first.
export async function coinTrades({ conn, coins, since, until = Infinity, PublicKey }) {
  const perCoin = await pool(coins, 3, async (c) => {
    const venues = [c.curve, c.poolPk].filter(Boolean);
    const sigs = [...new Set((await Promise.all(venues.map((a) => sigsSince(conn, new PublicKey(a), since)))).flat())];
    const txs = await readTxs(conn, sigs);
    const opts = { mint: c.mint, curve: c.curve, curveVault: c.curveVault, poolSolVault: c.poolSolVault, events: tradeEventsFor({ mint: c.mint, poolPk: c.poolPk, quoteMint: c.quoteMint, decimals: c.decimals }) };
    return txs.map((tx) => parseTrade(tx, opts)).filter((t) => t && t.time >= since && t.time < until).map((t) => ({ ...t, mint: c.mint }));
  });
  return perCoin.flat();
}

// Read the chain and score both sides. conn: a web3 Connection; PublicKey: the web3 class (passed in so this
// module stays free of a second web3 copy); global: Pump's global account.
export async function buildScore({ conn, cfg, global, PublicKey, now = Date.now() }) {
  const since = now - DAY;
  const coins = (await loadJanusCoins(conn, cfg, global)).filter((c) => c.side);
  const { sides, lead } = tallySides(coins, await coinTrades({ conn, coins, since, PublicKey }));
  return { at: now, net: cfg.net, window: '24h', sides, lead };
}
