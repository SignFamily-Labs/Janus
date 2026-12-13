// What a Janus coin trades against: SOL, or a tokenized stock (xStock). Each coin's pair is set at launch and kept
// on its bonding curve (curve.quoteMint; the zero key means SOL). Amounts in a pair are integers in its smallest
// unit: lamports for SOL (9 decimals), 1e-8 of a share for an xStock (8 decimals, Token-2022).
// The stocks below are the ones the launch program accepts as a pair on mainnet (checked 2026-12-12 against its live
// list: all 20 accepted, 8 decimals, Token-2022). Devnet has none.
import xs from './xstocks.json' with { type: 'json' };

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
const ZERO = '11111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export const SOL_PAIR = { key: 'SOL', symbol: 'SOL', name: 'SOL', mint: SOL_MINT, decimals: 9, program: TOKEN, stock: false };

const KEYS = ['NVDAx', 'TSLAx', 'SPYx', 'AAPLx', 'QQQx', 'MSTRx', 'COINx', 'HOODx', 'GOOGLx', 'METAx', 'AMZNx', 'MSFTx', 'PLTRx', 'CRCLx', 'GMEx', 'GLDx', 'AVGOx', 'MCDx', 'KOx', 'DFDVx'];
const NAME = { SPYx: 'S&P 500', QQQx: 'Nasdaq 100', GLDx: 'Gold', MCDx: "McDonald's", KOx: 'Coca-Cola', GMEx: 'GameStop', DFDVx: 'DeFi Dev', MSTRx: 'Strategy' };
export const STOCK_PAIRS = KEYS.map((k) => {
  const row = xs.stocks.find((s) => s[0] === k);
  return { key: k, symbol: k, name: NAME[k] ?? row[1].replace(/ (Inc|Corp|Corporation)\.?$/, ''), mint: row[2], decimals: 8, program: TOKEN_2022, stock: true };
});

const BY_MINT = new Map([SOL_PAIR, ...STOCK_PAIRS].map((p) => [p.mint, p]));
// A coin's pair from its curve's quote mint (a PublicKey or base58). Unknown mints come back as null.
export function pairOf(quoteMint) {
  const m = typeof quoteMint === 'string' ? quoteMint : quoteMint?.toBase58?.() ?? null;
  if (!m || m === ZERO) return SOL_PAIR;
  return BY_MINT.get(m) ?? null;
}
export const pairByKey = (key) => [SOL_PAIR, ...STOCK_PAIRS].find((p) => p.key === key) ?? null;

// An amount in a pair's smallest unit, as a number of whole units.
export const units = (raw, pair) => Number(raw) / 10 ** pair.decimals;

// SOL per whole unit of each pair, from public USD prices (Jupiter, keyless, cached a minute). SOL is always 1.
// Lists and the scoreboard compare coins across pairs in SOL with it; a pair with no price is left out.
const PRICE = 'https://lite-api.jup.ag/price/v3?ids=';
let cache = null;
export async function solRates(pairs = STOCK_PAIRS, fetchFn = (...a) => globalThis.fetch(...a)) {
  if (cache && Date.now() - cache.at < 60_000) return cache.rates;
  const mints = [SOL_MINT, ...pairs.filter((p) => p.stock).map((p) => p.mint)];
  const rates = { [SOL_MINT]: 1 };
  try {
    const r = await fetchFn(PRICE + mints.join(','));
    if (r.ok) Object.assign(rates, ratesFrom(await r.json(), mints));
  } catch { /* no prices: SOL coins still rank, stock coins wait for the next try */ }
  cache = { at: Date.now(), rates };
  return rates;
}
export function ratesFrom(json, mints) {
  const usd = (m) => Number(json?.[m]?.usdPrice);
  const sol = usd(SOL_MINT), out = {};
  if (!(sol > 0)) return out;
  for (const m of mints) if (m !== SOL_MINT && usd(m) > 0) out[m] = usd(m) / sol;
  return out;
}

// USD per whole unit of the given mints, live (Jupiter, keyless). Missing prices are left out. The Side Treasury books
// a stock's cost and reads its gains in USD.
export async function usdPrices(mints, fetchFn = (...a) => globalThis.fetch(...a)) {
  const r = await fetchFn(PRICE + mints.join(','));
  if (!r.ok) throw new Error(r.status + ' reading prices');
  const j = await r.json(), out = {};
  for (const m of mints) { const p = Number(j?.[m]?.usdPrice); if (p > 0) out[m] = p; }
  return out;
}
