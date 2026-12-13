// Every Janus coin on Solana, read straight from chain: no page code, so the site's server functions use it too.
// Janus coins are the ones whose creator-fee sharing config lists Janus first at 10%, then the burn (or Side Treasury)
// wallet at 30%, then the creator, with an optional holders share, locked (sol-lib janusSplit). One filtered scan finds them; then one batched read each for curves, mints and pools.
import { PublicKey } from '@solana/web3.js';
import { PUMP_SDK, PUMP_FEE_PROGRAM_ID, bondingCurvePda, canonicalPumpPoolPda, canonicalPumpPoolPdaWithQuote, feeSharingConfigPda } from './pump.mjs';
import { janusTokenRoute } from './janus-token.mjs';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { SHARE_OFFSET, janusSplit, curveStats } from './sol-lib.mjs';
import { pairOf, solRates } from './pairs.mjs';
import { coinInfos } from './chain.mjs';

// Launch time of a coin: the block time of the oldest transaction on its sharing config (made in the launch).
const born = new Map();
async function launchedAt(conn, cfgPk) {
  const k = cfgPk.toBase58();
  if (!born.has(k)) born.set(k, conn.getSignaturesForAddress(cfgPk, { limit: 1000 }).then((s) => (s.at(-1)?.blockTime ?? 0) * 1000).catch(() => 0));
  return born.get(k);
}

export async function loadJanusCoins(conn, cfg, global) {
  const accts = await conn.getProgramAccounts(PUMP_FEE_PROGRAM_ID, { filters: [{ memcmp: { offset: SHARE_OFFSET, bytes: cfg.janus } }] });
  const list = [];
  for (const { pubkey, account } of accts) {
    let sc; try { sc = PUMP_SDK.decodeSharingConfig(account); } catch { continue; }
    const split = janusSplit(sc, cfg);
    if (split) list.push({ cfgPk: pubkey, mint: sc.mint, creator: split.creator, split });
  }
  return withStats(conn, global, list);
}

// $JANUS, for the bot and the books only (it is not on the boards): launched outside Janus, its creator fee locked
// 100% to the rewards wallet (janus-token). Null until cfg.janusMint is set and its fee route is locked.
export async function loadJanusToken(conn, cfg, global) {
  if (!cfg.janusMint) return null;
  const mint = new PublicKey(cfg.janusMint), cfgPk = feeSharingConfigPda(mint);
  const acc = await conn.getAccountInfo(cfgPk);
  let sc = null; try { sc = acc && PUMP_SDK.decodeSharingConfig(acc); } catch { /* not a sharing config */ }
  if (!janusTokenRoute(sc, cfg)) return null;
  const curve = await conn.getAccountInfo(bondingCurvePda(mint));
  const creator = curve ? PUMP_SDK.decodeBondingCurve(curve).creator.toBase58() : cfg.team ?? null;
  const [coin] = await withStats(conn, global, [{ cfgPk, mint, creator, split: { creatorBps: 0, holderBps: 0, treasury: false } }]);
  return coin ? { ...coin, side: null } : null;
}

// Every coin the bot pays out and buys back: the Janus coins, plus $JANUS once its fee route is locked.
export async function loadBotCoins(conn, cfg, global) {
  const [coins, token] = await Promise.all([loadJanusCoins(conn, cfg, global), loadJanusToken(conn, cfg, global)]);
  return token ? [...coins, token] : coins;
}

// Prices, pools and launch times for coins found by their sharing config ({ cfgPk, mint, creator, split }).
async function withStats(conn, global, list) {
  if (!list.length) return [];
  const mints = list.map((x) => x.mint);
  const [curves, infos, times] = await Promise.all([
    conn.getMultipleAccountsInfo(mints.map((m) => bondingCurvePda(m))),
    coinInfos(conn, mints),
    Promise.all(list.map((x) => launchedAt(conn, x.cfgPk))),
  ]);
  const decoded = curves.map((a) => (a ? PUMP_SDK.decodeBondingCurve(a) : null));
  // Each coin's pair (SOL or a stock); a coin paired with anything else is not shown.
  const pairs = decoded.map((c) => (c ? pairOf(c.quoteMint) : null));
  const [pools, rates] = await Promise.all([graduatedPools(conn, mints, decoded, pairs), pairs.some((p) => p?.stock) ? solRates() : {}]);
  return list.map((x, i) => {
    const pair = pairs[i];
    if (!decoded[i] || !pair) return null;
    const stats = curveStats(decoded[i], global, pair.decimals), p = pools[i];
    // After graduation the curve is empty: price and market cap come from the pool.
    if (p) Object.assign(stats, { price: p.price, mcap: p.price * stats.supply, raised: p.sol, pool: true });
    // Amounts are in the coin's pair. rate turns them into SOL so coins on different pairs can be ranked together;
    // null while a stock has no price.
    const rate = pair.stock ? rates[pair.mint] ?? null : 1;
    const curveVault = pair.stock ? getAssociatedTokenAddressSync(new PublicKey(pair.mint), bondingCurvePda(x.mint), true, TOKEN_2022_PROGRAM_ID).toBase58() : null;
    return { ...infos[i], ...stats, curveCreatorFee: String(decoded[i].creatorFee ?? 0), pair: pair.key, quoteMint: pair.mint, decimals: pair.decimals, rate, mcapSol: rate == null ? null : stats.mcap * rate, raisedSol: rate == null ? null : stats.raised * rate,
      curve: bondingCurvePda(x.mint).toBase58(), curveVault, poolPk: p?.pk ?? null, poolSolVault: p?.vault ?? null, creator: x.creator, creatorBps: x.split.creatorBps, holderBps: x.split.holderBps, treasury: x.split.treasury, sharingConfig: x.cfgPk.toBase58(), launchedAt: times[i] || null, order: times[i] || 0 };
  }).filter(Boolean).sort((a, b) => b.order - a.order);
}

// The canonical pool a graduated coin moves to: keyed by the coin alone for SOL, by coin and pair for a stock.
export function poolOf(mint, pair) {
  const m = typeof mint === 'string' ? new PublicKey(mint) : mint;
  return pair.stock ? canonicalPumpPoolPdaWithQuote(m, new PublicKey(pair.mint)) : canonicalPumpPoolPda(m);
}

// Pool reserves for the coins whose curve is complete (one batched read). Coins made by create_v2 are Token-2022.
// sol and vault are the pool's pair side: SOL, or the stock for a stock-paired coin.
async function graduatedPools(conn, mints, curves, pairs) {
  const idx = curves.map((c, i) => (c?.complete && pairs[i] ? i : -1)).filter((i) => i >= 0);
  const out = new Array(mints.length).fill(null);
  if (!idx.length) return out;
  const keys = idx.flatMap((i) => {
    const pool = poolOf(mints[i], pairs[i]), q = pairs[i];
    return [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID].map((tp) => getAssociatedTokenAddressSync(mints[i], pool, true, tp))
      .concat(getAssociatedTokenAddressSync(new PublicKey(q.mint), pool, true, new PublicKey(q.program)));
  });
  const accs = (await conn.getMultipleParsedAccounts(keys)).value;
  idx.forEach((i, j) => {
    const amt = (a) => Number(a?.data?.parsed?.info?.tokenAmount?.amount ?? 0), q = 10 ** pairs[i].decimals;
    const base = amt(accs[3 * j]) || amt(accs[3 * j + 1]), sol = amt(accs[3 * j + 2]);
    if (base && sol) out[i] = { price: (sol / q) / (base / 1e6), sol: sol / q, pk: poolOf(mints[i], pairs[i]).toBase58(), vault: keys[3 * j + 2].toBase58() };
  });
  return out;
}
