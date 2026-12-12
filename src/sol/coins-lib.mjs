// Every Janus coin on Solana, read straight from chain: no page code, so the site's server functions use it too.
// Janus coins are the ones whose creator-fee sharing config lists Janus first at 10%, the burn wallet at 30% and the
// creator at 60%, locked. One filtered scan finds them; then one batched read each for curves, mints and pools.
import { PUMP_SDK, PUMP_FEE_PROGRAM_ID, bondingCurvePda, canonicalPumpPoolPda } from '@pump-fun/pump-sdk';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { SHARE_OFFSET, janusCreator, curveStats } from './sol-lib.mjs';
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
    const creator = janusCreator(sc, cfg);
    if (creator) list.push({ cfgPk: pubkey, mint: sc.mint, creator });
  }
  if (!list.length) return [];
  const mints = list.map((x) => x.mint);
  const [curves, infos, times] = await Promise.all([
    conn.getMultipleAccountsInfo(mints.map((m) => bondingCurvePda(m))),
    coinInfos(conn, mints),
    Promise.all(list.map((x) => launchedAt(conn, x.cfgPk))),
  ]);
  const decoded = curves.map((a) => (a ? PUMP_SDK.decodeBondingCurve(a) : null));
  const pools = await graduatedPools(conn, mints, decoded);
  return list.map((x, i) => {
    if (!decoded[i]) return null;
    const stats = curveStats(decoded[i], global), p = pools[i];
    // After graduation the curve is empty: price and market cap come from the pool.
    if (p) Object.assign(stats, { price: p.price, mcap: p.price * stats.supply, raised: p.sol, pool: true });
    return { ...infos[i], ...stats, curve: bondingCurvePda(x.mint).toBase58(), poolPk: p?.pk ?? null, poolSolVault: p?.vault ?? null, creator: x.creator, sharingConfig: x.cfgPk.toBase58(), launchedAt: times[i] || null, order: times[i] || 0 };
  }).filter(Boolean).sort((a, b) => b.order - a.order);
}

// Pool reserves for the coins whose curve is complete (one batched read). Coins made by create_v2 are Token-2022.
async function graduatedPools(conn, mints, curves) {
  const idx = curves.map((c, i) => (c?.complete ? i : -1)).filter((i) => i >= 0);
  const out = new Array(mints.length).fill(null);
  if (!idx.length) return out;
  const keys = idx.flatMap((i) => { const pool = canonicalPumpPoolPda(mints[i]); return [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID].map((tp) => getAssociatedTokenAddressSync(mints[i], pool, true, tp)).concat(getAssociatedTokenAddressSync(NATIVE_MINT, pool, true, TOKEN_PROGRAM_ID)); });
  const accs = (await conn.getMultipleParsedAccounts(keys)).value;
  idx.forEach((i, j) => {
    const amt = (a) => Number(a?.data?.parsed?.info?.tokenAmount?.amount ?? 0);
    const base = amt(accs[3 * j]) || amt(accs[3 * j + 1]), sol = amt(accs[3 * j + 2]);
    if (base && sol) out[i] = { price: (sol / 1e9) / (base / 1e6), sol: sol / 1e9, pk: canonicalPumpPoolPda(mints[i]).toBase58(), vault: keys[3 * j + 2].toBase58() };
  });
  return out;
}
