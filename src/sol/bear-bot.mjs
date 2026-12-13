// The Bear Side Treasury run. Server only: it signs with the treasury wallet, whose key lives in the host's settings
// and nowhere else. Runs two hours after the daily payouts (stage 3), in this order, each step small enough for the
// function's time limit (what does not fit waits for the next day):
//   1. fund: swap each Bear treasury coin's new arrivals (SOL or stock) into USDC, issuing it units of the short
//   2. take: a coin with a gain takes it out in USDC (from idle USDC, or by trimming the short), swaps it into its
//      pair, buys the coin and burns it
//   3. short: put idle USDC into the SOL short, keeping it at about 1x
//   4. stop: keep the standing stop 40% above the short's average entry
// The short's orders are filled by Jupiter's keeper a few seconds after the bot's request (bear-lib has the rules).
import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { sigsSince, readTxs } from './score-lib.mjs';
import { BEAR_RULES, USDC, readBear, navOf, unitsFor, planBear, planShort, stopPriceFor } from './bear-lib.mjs';
import { send, memo, stockOf, tableOf, buyIxs, burnAll } from './burn-bot.mjs';
import { usdPrices, SOL_MINT } from './pairs.mjs';
import { swapQuote, swapInstructions, lookupTables } from './jup.mjs';
import { OnlinePumpSdk } from './pump.mjs';
import { increaseShort, decreaseShort, stopShort, updateStop, custodyOracles, decodePosition, shortPositionPda, shortValue, cumulativeRate, openRequests, requestPda, SOL_CUSTODY, USDC_CUSTODY, USDC_MINT, INCREASE_CHANGE, DECREASE_CHANGE } from './jup-perps.mjs';

const SOL_RESERVE = 20_000_000n; // 0.02 SOL stays for network fees and the perps requests' rent (returned on fill)
const SLIP_BPS = 100; // swaps into and out of USDC
const PRICE_SLIP = 2n; // percent, for the short's orders
const DEADLINE_MS = 42_000; // stop starting new steps past this, inside the function's 60 s

export const bearCoinsOf = (coins) => coins.filter((c) => c.treasury && c.side === 'bear');
const listOf = (coins) => Object.fromEntries(bearCoinsOf(coins).map((c) => { const s = stockOf(c); return [c.mint, { pair: s ? s.p.mint : SOL_MINT, sol: !s }]; }));
const counter = () => BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
const micro = (usd) => BigInt(Math.round(usd * 1e6));

// The short as it stands: position, what it is worth, idle and pending USDC, the stop. owner: the treasury wallet.
export async function shortNow(conn, owner) {
  const position = shortPositionPda(owner), usdcAta = getAssociatedTokenAddressSync(USDC_MINT, owner, true);
  const [posAcc, custAcc, solCust, ataAcc, prices, reqs] = await Promise.all([
    conn.getAccountInfo(position), conn.getAccountInfo(USDC_CUSTODY), conn.getAccountInfo(SOL_CUSTODY),
    conn.getTokenAccountBalance(usdcAta).catch(() => null), usdPrices([SOL_MINT]), openRequests(conn, position).catch(() => [])]);
  const pos = decodePosition(posAcc?.data), solPrice = prices[SOL_MINT] ? micro(prices[SOL_MINT]) : null;
  if (!solPrice) throw new Error('No live SOL price');
  const v = shortValue(pos, { solPrice, usdcRate: cumulativeRate(custAcc.data) });
  const idle = BigInt(ataAcc?.value?.amount ?? 0);
  const pending = reqs.filter((r) => r.change === INCREASE_CHANGE && !r.stop && !r.executed).reduce((s, r) => s + r.collateralDelta, 0n);
  const stop = reqs.find((r) => r.stop && r.entire) ?? null;
  return { position, pos, solPrice, oracles: custodyOracles(solCust.data), idle, pending, short: v, stop, nav: navOf({ idle, pending, short: v.value }) };
}

// The books: Bear treasury coins and the shared short.
export async function bearNow({ conn, cfg, coins }) {
  const list = listOf(coins);
  if (!cfg.sideTreasury || !Object.keys(list).length) return { coins: {}, units: 0n, stops: [], short: null };
  const owner = new PublicKey(cfg.sideTreasury);
  const { sigs } = await sigsSince(conn, owner, 0, { all: true });
  const books = readBear((await readTxs(conn, sigs)).filter(Boolean), { treasury: cfg.sideTreasury, coins: list });
  return { ...books, short: await shortNow(conn, owner).catch(() => null) };
}

// Wait for Jupiter's keeper to fill (and close) a request; false if it has not within the time.
async function filled(conn, request, ms = 25_000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 2500));
    if (!(await conn.getAccountInfo(request))) return true;
  }
  return false;
}

// A swap through Jupiter with a memo in the same transaction. Returns { sig, out (least it returned) }.
async function swapWith(conn, key, { inputMint, outputMint, amount, note }) {
  const q = await swapQuote({ inputMint, outputMint, amount: String(amount), slippageBps: SLIP_BPS });
  const ix = await swapInstructions(q, key.publicKey);
  const sig = await send(conn, key, [...ix.setup, ix.swap, ...ix.cleanup, memo(key.publicKey, note(q))], 600_000, await lookupTables(conn, ix.tables));
  return { sig, quote: q, out: BigInt(q.otherAmountThreshold) };
}

// The run. key: the treasury wallet's Keypair. dry: plan only. Returns a report.
export async function runBear({ conn, cfg, key, coins, dry = false, rules = BEAR_RULES, log = () => {}, started = Date.now() }) {
  if (key.publicKey.toBase58() !== cfg.sideTreasury) throw new Error('The treasury key does not match the treasury wallet in the settings.');
  const report = { coins: 0, funds: [], takes: [], buys: [], burns: [], shorts: [], stop: null, plans: [], errors: [] };
  const fail = (step, c, e) => { report.errors.push({ step, mint: c?.mint ?? null, error: String(e?.message ?? e).slice(0, 200) }); log('✗ bear', step, c?.symbol ?? '', String(e?.message ?? e).slice(0, 160)); };
  const late = () => Date.now() - started > DEADLINE_MS;
  const mine = bearCoinsOf(coins);
  if (!mine.length) return report;
  report.coins = mine.length;
  const owner = key.publicKey;
  let books = await bearNow({ conn, cfg, coins });
  if (!books.short) throw new Error('The short could not be read');

  // 1) fund: new arrivals into USDC, at most two coins a day.
  const prices = await usdPrices([...new Set(mine.map((c) => stockOf(c)?.p.mint ?? SOL_MINT))]);
  let solFree = BigInt(await conn.getBalance(owner)) - SOL_RESERVE;
  for (const c of mine.filter((x) => (books.coins[x.mint]?.unfunded ?? 0n) > 0n).slice(0, 2)) {
    if (late()) break;
    const s = stockOf(c), b = books.coins[c.mint];
    let amount = b.unfunded;
    if (!s) { if (solFree <= 0n) continue; if (amount > solFree) amount = solFree; }
    const usd = (Number(amount) / 10 ** (s ? s.p.decimals : 9)) * (prices[s ? s.p.mint : SOL_MINT] ?? 0);
    if (micro(usd) < rules.minFundMicroUsd) continue;
    if (dry) { report.funds.push({ mint: c.mint, plan: String(amount), usd }); continue; }
    try {
      const { nav } = await shortNow(conn, owner), total = books.units;
      const r = await swapWith(conn, key, { inputMint: s ? s.p.mint : SOL_MINT, outputMint: USDC, amount, note: (q) => `janus:bear-fund ${c.mint} ${amount} ${unitsFor(BigInt(q.outAmount), { units: total, nav })}` });
      if (!s) solFree -= amount;
      report.funds.push({ mint: c.mint, sig: r.sig }); log('bear fund', c.symbol, r.sig);
      books = await bearNow({ conn, cfg, coins });
    } catch (e) { fail('fund', c, e); }
  }

  // 2) take gains: one coin a day.
  let st = books.short;
  for (const c of mine) {
    const b = books.coins[c.mint]; if (!b) continue;
    const plan = planBear(b, { units: books.units, nav: st.nav }, rules);
    report.plans.push({ mint: c.mint, value: String(plan.value), cost: String(plan.cost), gain: String(plan.gain), take: String(plan.take), why: plan.why });
  }
  const winner = report.plans.find((p) => BigInt(p.take) > 0n);
  if (winner && !dry && !late()) {
    const c = mine.find((x) => x.mint === winner.mint), s = stockOf(c), take = BigInt(winner.take);
    try {
      // Not enough idle USDC: trim the short by the share it needs, and wait for the keeper.
      if (st.idle < take && st.short.value > 0n) {
        const need = take - st.idle, f = (x) => (x * need + st.short.value - 1n) / st.short.value;
        const n = counter(), ix = decreaseShort({ owner, sizeUsd: f(st.pos.sizeUsd), collateralUsd: f(st.pos.collateralUsd), maxPrice: (st.solPrice * (100n + PRICE_SLIP)) / 100n, counter: n });
        await send(conn, key, [ix, memo(owner, `janus:bear-trim ${c.mint} ${need}`)], 300_000);
        if (!(await filled(conn, requestPda(st.position, n, DECREASE_CHANGE)))) throw new Error('The trim was not filled yet');
        st = await shortNow(conn, owner);
      }
      // Units given back: the USD taken at today's value, never more than the coin holds.
      const spend = st.idle < take ? st.idle : take, have = books.coins[c.mint].units, u = (spend * books.units) / st.nav, units = u < have ? u : have;
      const r = await swapWith(conn, key, { inputMint: USDC, outputMint: s ? s.p.mint : SOL_MINT, amount: spend, note: () => `janus:bear-take ${c.mint} ${units}` });
      report.takes.push({ mint: c.mint, sig: r.sig, usd: String(spend) }); log('bear take', c.symbol, r.sig);
      const tokenProgram = (await conn.getAccountInfo(new PublicKey(c.mint))).owner;
      const { ixs, stock } = await buyIxs(conn, new OnlinePumpSdk(conn), owner, c, r.out, tokenProgram);
      const sig = await send(conn, key, [...ixs, memo(owner, 'janus:bear-buyback ' + c.mint)], 400_000, stock ? await tableOf(conn, cfg) : null);
      report.buys.push({ mint: c.mint, sig }); log('bear buyback', c.symbol, sig);
      const burn = await burnAll(conn, key, c, tokenProgram, 'janus:bear-burn ' + c.mint);
      if (burn) report.burns.push({ mint: c.mint, sig: burn });
      st = await shortNow(conn, owner);
    } catch (e) { fail('take', c, e); }
  }

  // 3) short: idle USDC into the SOL short, toward 1x.
  const add = planShort({ value: st.nav, size: st.short.size, idle: st.idle, open: st.short.size > 0n }, rules);
  if (add && !late()) {
    if (dry) report.shorts.push({ plan: { size: String(add.sizeDelta), collateral: String(add.collateral) } });
    else {
      try {
        const n = counter();
        await send(conn, key, [increaseShort({ owner, sizeUsd: add.sizeDelta, collateral: add.collateral, minPrice: (st.solPrice * (100n - PRICE_SLIP)) / 100n, counter: n }), memo(owner, `janus:bear-short ${add.collateral} ${add.sizeDelta}`)], 300_000);
        const ok = await filled(conn, requestPda(st.position, n, INCREASE_CHANGE));
        report.shorts.push({ size: String(add.sizeDelta), collateral: String(add.collateral), filled: ok }); log('bear short', String(add.sizeDelta), ok ? 'filled' : 'pending');
        st = await shortNow(conn, owner);
      } catch (e) { fail('short', null, e); }
    }
  }

  // 4) the standing stop, 40% above the average entry (moved when the entry has moved by more than 1%).
  if (st.short.size > 0n) {
    const want = stopPriceFor(st.pos.price, rules), have = st.stop?.triggerPrice ?? null;
    const off = have == null || (have > want ? have - want : want - have) * 100n > want;
    if (off) {
      if (dry) report.stop = { plan: String(want), have: have == null ? null : String(have) };
      else {
        try {
          const ix = have == null ? stopShort({ owner, stopPrice: want, oracles: st.oracles, counter: counter() }) : updateStop({ owner, request: st.stop.pubkey, stopPrice: want, oracles: st.oracles, sizeUsd: st.stop.sizeUsdDelta });
          report.stop = { sig: await send(conn, key, [ix, memo(owner, `janus:bear-stop ${want}`)], 300_000), price: String(want) };
        } catch (e) { fail('stop', null, e); }
      }
    }
  }
  return report;
}
