// The Side Treasury run. Server only: it signs with the treasury wallet, whose key lives in the host's settings and
// nowhere else. Called from the daily run after the fee payouts (burn-bot pays every coin's waiting fees, which sends a
// treasury coin's 30% here, in its stock). For each treasury coin: book what arrived at the stock's live USD price,
// then, once the coin's shares have gained enough, spend the gain buying the coin and burn it (treasury-lib).
import { PublicKey } from '@solana/web3.js';
import { sigsSince, readTxs } from './score-lib.mjs';
import { TREASURY_RULES, readTreasury, planTreasury } from './treasury-lib.mjs';
import { send, memo, stockOf, tableOf, buyIxs, burnAll } from './burn-bot.mjs';
import { usdPrices } from './pairs.mjs';
import { OnlinePumpSdk } from './pump.mjs';

// Bull treasury coins only (a Bear coin's treasury is a short: bear-bot).
const bullOf = (c) => c.treasury && c.side === 'bull' && stockOf(c);
const stocksOf = (coins) => Object.fromEntries(coins.filter(bullOf).map((c) => { const s = stockOf(c); return [c.mint, { mint: s.p.mint, decimals: s.p.decimals }]; }));

// The treasury wallet's books. coins: Janus coins.
export async function treasuryNow({ conn, cfg, coins }) {
  if (!cfg.sideTreasury) return { coins: {} };
  const stocks = stocksOf(coins);
  const { sigs } = await sigsSince(conn, new PublicKey(cfg.sideTreasury), 0, { all: true });
  return readTreasury((await readTxs(conn, sigs)).filter(Boolean), { treasury: cfg.sideTreasury, mints: Object.keys(stocks), stocks });
}

// The run. key: the treasury wallet's Keypair. dry: plan only. Returns a report.
export async function runTreasury({ conn, cfg, key, coins, dry = false, rules = TREASURY_RULES, log = () => {} }) {
  if (key.publicKey.toBase58() !== cfg.sideTreasury) throw new Error('The treasury key does not match the treasury wallet in the settings.');
  const report = { booked: [], buys: [], burns: [], plans: [], errors: [] };
  const fail = (step, c, e) => { report.errors.push({ step, mint: c?.mint ?? null, error: String(e?.message ?? e).slice(0, 200) }); log('✗ treasury', step, c?.symbol ?? '', String(e?.message ?? e).slice(0, 160)); };
  const mine = coins.filter(bullOf);
  if (!mine.length) return report;
  const usd = await usdPrices([...new Set(mine.map((c) => stockOf(c).p.mint))]);
  const programOf = async (mint) => (await conn.getAccountInfo(new PublicKey(mint))).owner;

  // 1) book new shares at today's price, so each coin's cost is on chain.
  let books = await treasuryNow({ conn, cfg, coins });
  for (const c of mine) {
    const s = stockOf(c), b = books.coins[c.mint], price = usd[s.p.mint];
    if (!b || b.unbooked <= 0n || !price) continue;
    const micro = BigInt(Math.round(price * 1e6));
    if (dry) { report.booked.push({ mint: c.mint, plan: String(b.unbooked), microUsd: String(micro) }); continue; }
    try { const sig = await send(conn, key, [memo(key.publicKey, `janus:treasury-book ${c.mint} ${b.unbooked} ${micro}`)], 20_000); report.booked.push({ mint: c.mint, sig }); log('treasury booked', c.symbol, sig); }
    catch (e) { fail('book', c, e); }
  }
  if (report.booked.length && !dry) books = await treasuryNow({ conn, cfg, coins });

  // 2) spend gains: buy the coin with the gain's worth of shares, then burn it.
  for (const c of mine) {
    const s = stockOf(c), b = books.coins[c.mint];
    if (!b) continue;
    // Finish a burn a stopped run left behind.
    if (b.bought > b.burned && !dry) {
      try { const sig = await burnAll(conn, key, c, await programOf(c.mint), 'janus:treasury-burn ' + c.mint); if (sig) report.burns.push({ mint: c.mint, sig }); }
      catch (e) { fail('burn', c, e); }
    }
    const plan = planTreasury({ held: b.held, booked: b.booked, costMicroUsd: b.costMicroUsd, usd: usd[s.p.mint], solPerShare: c.rate, decimals: s.p.decimals, rules });
    report.plans.push({ mint: c.mint, valueUsd: plan.valueUsd, costUsd: plan.costUsd, gainUsd: plan.gainUsd, sell: String(plan.sell), why: plan.why });
    if (!plan.sell || dry) continue;
    try {
      const tokenProgram = await programOf(c.mint);
      const { ixs } = await buyIxs(conn, new OnlinePumpSdk(conn), key.publicKey, c, plan.sell, tokenProgram);
      const sig = await send(conn, key, [...ixs, memo(key.publicKey, 'janus:treasury-buyback ' + c.mint)], 400_000, await tableOf(conn, cfg));
      report.buys.push({ mint: c.mint, sig, stock: String(plan.sell) }); log('treasury buyback', c.symbol, sig);
      const burn = await burnAll(conn, key, c, tokenProgram, 'janus:treasury-burn ' + c.mint);
      if (burn) report.burns.push({ mint: c.mint, sig: burn });
    } catch (e) { fail('buyback', c, e); }
  }
  return report;
}
