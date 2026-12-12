// The community pot's weekly run. Server only: it signs with the pot wallet, whose key lives in the host's settings and
// nowhere else. Called from the daily run (burn-bot); it pays the week that last ended, once: launch rebates first, then
// the champion burn. A run that stops halfway is finished by the next one: what this week already paid is read from
// the pot's own memos, and any champion coin the pot still holds is burned.
import { PublicKey, SystemProgram } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { OnlinePumpSdk } from './pump.mjs';
import { sigsSince, readTxs, coinTrades } from './score-lib.mjs';
import { POT_RULES, lastWeek, pickChampion, rebatesFor, planPot, readPot } from './pot-lib.mjs';
import { send, buyIxs, burnAll, memo, stockOf, tableOf } from './burn-bot.mjs';
import { swapQuote, swapInstructions, lookupTables } from './jup.mjs';

const REBATES_PER_TX = 6;

// The pot's books: every transaction on the pot wallet. Shared with the public page.
export async function potNow({ conn, cfg }) {
  if (!cfg.pot) return { in: 0n, weeks: {}, events: [] };
  const { sigs } = await sigsSince(conn, new PublicKey(cfg.pot), 0, { all: true });
  return readPot((await readTxs(conn, sigs)).filter(Boolean), { pot: cfg.pot });
}

// The wallet that paid for each coin's launch: the fee payer of its first transaction.
async function launchersOf(conn, coins) {
  const out = {};
  for (const c of coins) {
    const { sigs } = await sigsSince(conn, new PublicKey(c.sharingConfig), 0, { all: true });
    const [tx] = sigs.length ? await readTxs(conn, [sigs.at(-1)]) : [null];
    const k = tx?.transaction.message.accountKeys[0];
    if (k) out[c.mint] = typeof k === 'string' ? k : k.pubkey?.toBase58?.() ?? String(k.pubkey);
  }
  return out;
}
async function janusHeld(conn, wallets, janusMint) {
  const out = {};
  for (const w of new Set(wallets)) {
    const r = await conn.getParsedTokenAccountsByOwner(new PublicKey(w), { mint: new PublicKey(janusMint) }).catch(() => null);
    out[w] = (r?.value ?? []).reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  }
  return out;
}

// The week's standing and payouts, without sending anything. coins: Janus coins.
export async function potPlan({ conn, cfg, coins, now = Date.now(), rules = POT_RULES, books = null }) {
  const week = lastWeek(now);
  const trades = await coinTrades({ conn, coins: coins.filter((c) => c.side || (c.launchedAt >= week.start && c.launchedAt < week.end)), since: week.start, until: week.end, PublicKey });
  const { champion, standing } = pickChampion(coins, trades, cfg.janusMint ?? null);
  let rebates = [];
  if (cfg.janusMint) {
    const fresh = coins.filter((c) => c.launchedAt >= week.start && c.launchedAt < week.end && c.mint !== cfg.janusMint);
    const launchers = await launchersOf(conn, fresh);
    rebates = rebatesFor({ coins, trades, week, launchers, holdings: await janusHeld(conn, Object.values(launchers), cfg.janusMint), janusMint: cfg.janusMint, rules });
  }
  books ??= await potNow({ conn, cfg });
  const w = books.weeks[week.id];
  const done = { rebates: !!w?.rebates.length, champion: !!w?.champion };
  const balance = BigInt(await conn.getBalance(new PublicKey(cfg.pot)));
  return { week, standing, champion, ...planPot({ balance, rebates, champion, done, rules }), done, books };
}

// One champion buy with SOL. A stock-paired champion: swap the SOL into its stock and buy with what the swap is sure to
// return, in one transaction.
async function championBuy(conn, sdk, kp, c, lamports, tokenProgram, cfg, note) {
  const s = stockOf(c);
  if (!s) {
    const { ixs } = await buyIxs(conn, sdk, kp.publicKey, c, lamports, tokenProgram);
    return send(conn, kp, [...ixs, memo(kp.publicKey, note)], c.poolPk ? 400_000 : 300_000);
  }
  const q = await swapQuote({ inputMint: NATIVE_MINT.toBase58(), outputMint: s.p.mint, amount: lamports.toString(), slippageBps: 100 });
  const sw = await swapInstructions(q, kp.publicKey);
  const { ixs } = await buyIxs(conn, sdk, kp.publicKey, c, BigInt(q.otherAmountThreshold), tokenProgram);
  const luts = [...(await tableOf(conn, cfg)), ...(await lookupTables(conn, sw.tables))];
  return send(conn, kp, [...sw.setup, sw.swap, ...sw.cleanup, ...ixs, memo(kp.publicKey, note)], 1_000_000, luts);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// The weekly run. key: the pot wallet's Keypair. coins: Janus coins. Returns a report; dry: plan only.
export async function runPot({ conn, cfg, key, coins, now = Date.now(), dry = false, rules = POT_RULES, gapMs = [2000, 8000], log = () => {} }) {
  if (key.publicKey.toBase58() !== cfg.pot) throw new Error('The pot key does not match the pot wallet in the settings.');
  const sdk = new OnlinePumpSdk(conn), byMint = Object.fromEntries(coins.map((c) => [c.mint, c]));
  const report = { week: null, rebates: [], buys: [], burns: [], why: '', errors: [] };
  const fail = (step, e) => { report.errors.push({ step, error: String(e?.message ?? e).slice(0, 200) }); log('✗ pot', step, String(e?.message ?? e).slice(0, 160)); };
  const programOf = async (mint) => (await conn.getAccountInfo(new PublicKey(mint))).owner;

  // Finish any champion burn a stopped run left behind.
  const books = await potNow({ conn, cfg });
  for (const w of Object.values(books.weeks)) {
    const ch = w.champion, c = ch && byMint[ch.mint];
    if (!c || ch.bought <= ch.burned || dry) continue;
    try { const sig = await burnAll(conn, key, c, await programOf(c.mint), `janus:champion-burn ${w.id} ${c.mint}`); if (sig) report.burns.push({ week: w.id, mint: c.mint, sig }); }
    catch (e) { fail('burn', e); }
  }

  const plan = await potPlan({ conn, cfg, coins, now, rules, books });
  report.week = plan.week.id; report.why = plan.why;
  report.plan = { budget: String(plan.budget), rebates: plan.rebates.map((r) => ({ ...r, lamports: String(r.lamports) })), buys: plan.buys.map(String), champion: plan.champion };
  if (dry) return report;

  // Rebates, a few to a transaction, each transaction naming its week and coins.
  for (let i = 0; i < plan.rebates.length; i += REBATES_PER_TX) {
    const batch = plan.rebates.slice(i, i + REBATES_PER_TX);
    try {
      const ixs = batch.map((r) => SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: new PublicKey(r.to), lamports: r.lamports }));
      const sig = await send(conn, key, [...ixs, memo(key.publicKey, `janus:rebate ${plan.week.id} ${batch.map((r) => r.mint).join(' ')}`)], 50_000);
      report.rebates.push(...batch.map((r) => ({ to: r.to, mint: r.mint, sig }))); log('rebates', batch.length, sig);
    } catch (e) { fail('rebate', e); break; }
  }

  // The champion burn.
  const c = plan.champion && byMint[plan.champion.mint];
  if (c && plan.buys.length) {
    const tokenProgram = await programOf(c.mint);
    for (const lamports of plan.buys) {
      try { const sig = await championBuy(conn, sdk, key, c, lamports, tokenProgram, cfg, `janus:champion ${plan.week.id} ${c.mint}`); report.buys.push({ mint: c.mint, sig, lamports: String(lamports) }); log('champion buy', c.symbol, Number(lamports) / 1e9, sig); }
      catch (e) { fail('champion', e); break; }
      await pause(gapMs[0] + Math.random() * (gapMs[1] - gapMs[0]));
    }
    try { const sig = await burnAll(conn, key, c, tokenProgram, `janus:champion-burn ${plan.week.id} ${c.mint}`); if (sig) { report.burns.push({ week: plan.week.id, mint: c.mint, sig }); log('champion burn', c.symbol, sig); } }
    catch (e) { fail('burn', e); }
  }
  return report;
}
