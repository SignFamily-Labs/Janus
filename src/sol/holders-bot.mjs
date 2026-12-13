// The holder-rewards run. Server only: it signs with the holders wallet, whose key lives in the host's settings and
// nowhere else. Called from the daily run after the fee payouts (burn-bot pays every coin's waiting fees, which sends
// each coin's holder part here). For each coin with a holder share: swap a stock coin's stock to SOL, read who holds
// the coin right now, and pay its waiting SOL out pro rata (holders-lib).
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { NATIVE_MINT, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { sigsSince, readTxs } from './score-lib.mjs';
import { HOLDER_RULES, readHolders, planHolders } from './holders-lib.mjs';
import { send, memo, stockOf, walletsOf } from './burn-bot.mjs';
import { swapQuote, swapInstructions, lookupTables } from './jup.mjs';
import { bondingCurvePda } from './pump.mjs';

// The holders wallet's books. coins: Janus coins.
export async function holdersNow({ conn, cfg, coins }) {
  if (!cfg.holders) return { coins: {} };
  const mints = coins.filter((c) => c.holderBps > 0).map((c) => c.mint);
  const { sigs } = await sigsSince(conn, new PublicKey(cfg.holders), 0, { all: true });
  const stocks = Object.fromEntries(coins.filter((c) => c.holderBps > 0 && c.pair && c.pair !== 'SOL').map((c) => [c.mint, c.quoteMint]));
  return readHolders((await readTxs(conn, sigs)).filter(Boolean), { holders: cfg.holders, mints, stocks });
}

// Every wallet holding the coin now: [{ owner, amount }] (raw units), from its token accounts.
export async function holdersOf(conn, mint) {
  const m = new PublicKey(mint), program = (await conn.getAccountInfo(m)).owner;
  const accs = await conn.getParsedProgramAccounts(program, { filters: [{ memcmp: { offset: 0, bytes: m.toBase58() } }] });
  return accs.map(({ account }) => account.data?.parsed?.info).filter((i) => i?.mint === mint && i.state !== 'frozen')
    .map((i) => ({ owner: i.owner, amount: BigInt(i.tokenAmount.amount) }));
}

// Wallets that never get holder rewards: the coin's curve and pool, every Janus wallet, and the coin's creator.
export function excludedFor(c, cfg) {
  const w = walletsOf(cfg);
  return [bondingCurvePda(new PublicKey(c.mint)).toBase58(), c.poolPk, c.creator, cfg.janus, cfg.holders, cfg.sideTreasury, ...Object.values(w)].filter(Boolean);
}

// The run. key: the holders wallet's Keypair. dry: plan only. Returns a report.
export async function runHolders({ conn, cfg, key, coins, dry = false, rules = HOLDER_RULES, log = () => {} }) {
  if (key.publicKey.toBase58() !== cfg.holders) throw new Error('The holders key does not match the holders wallet in the settings.');
  const report = { swaps: [], payouts: [], plans: [], errors: [] };
  const fail = (step, c, e) => { report.errors.push({ step, mint: c?.mint ?? null, error: String(e?.message ?? e).slice(0, 200) }); log('✗ holders', step, c?.symbol ?? '', String(e?.message ?? e).slice(0, 160)); };
  const mine = coins.filter((c) => c.holderBps > 0);
  if (!mine.length) return report;

  // 1) stock coins: swap the waiting stock to SOL (only this coin's part, and only what the wallet holds).
  let books = await holdersNow({ conn, cfg, coins });
  for (const c of mine) {
    const s = stockOf(c), b = books.coins[c.mint];
    if (!s || !b || b.stockWaiting <= 0n || c.rate == null) continue;
    const held = BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(s.mint, key.publicKey, true, s.program)).catch(() => null))?.value?.amount ?? 0);
    const amount = b.stockWaiting < held ? b.stockWaiting : held;
    if ((Number(amount) / 10 ** s.p.decimals) * c.rate < rules.minSwapSol) continue;
    if (dry) { report.swaps.push({ mint: c.mint, plan: String(amount) }); continue; }
    try {
      const q = await swapQuote({ inputMint: s.p.mint, outputMint: NATIVE_MINT.toBase58(), amount: amount.toString(), slippageBps: 100 });
      const sw = await swapInstructions(q, key.publicKey);
      const sig = await send(conn, key, [...sw.setup, sw.swap, ...sw.cleanup, memo(key.publicKey, 'janus:holders-swap ' + c.mint)], 600_000, await lookupTables(conn, sw.tables));
      report.swaps.push({ mint: c.mint, sig }); log('holders swap', c.symbol, sig);
    } catch (e) { fail('swap', c, e); }
  }
  if (report.swaps.length && !dry) books = await holdersNow({ conn, cfg, coins });

  // 2) pay each coin's holders, never more than the coin's own waiting SOL or the wallet's float.
  let wallet = BigInt(await conn.getBalance(key.publicKey));
  const RESERVE = 5_000_000n;
  for (const c of mine) {
    const b = books.coins[c.mint];
    const room = wallet > RESERVE ? wallet - RESERVE : 0n, avail = b ? (b.available < room ? b.available : room) : 0n;
    if (avail < rules.minRunLamports) { report.plans.push({ mint: c.mint, why: 'Less than 0.01 SOL waiting', waiting: String(b?.available ?? 0n) }); continue; }
    let plan;
    try { plan = planHolders({ available: avail, balances: await holdersOf(conn, c.mint), exclude: excludedFor(c, cfg), rules }); }
    catch (e) { fail('holders', c, e); continue; }
    report.plans.push({ mint: c.mint, wallets: plan.pay.length, total: String(plan.total) });
    if (dry || !plan.pay.length) continue;
    for (let i = 0; i < plan.pay.length; i += rules.perTx) {
      const batch = plan.pay.slice(i, i + rules.perTx);
      try {
        const ixs = batch.map((p) => SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: new PublicKey(p.owner), lamports: p.lamports }));
        const sig = await send(conn, key, [...ixs, memo(key.publicKey, 'janus:holders ' + c.mint)], 60_000);
        report.payouts.push({ mint: c.mint, sig, wallets: batch.length }); log('holders paid', c.symbol, batch.length, sig);
      } catch (e) { fail('pay', c, e); break; }
    }
    wallet = BigInt(await conn.getBalance(key.publicKey));
  }
  return report;
}
