// Server side of the scoreboard and the price charts: connects to the private RPC and keeps results briefly, so
// many visitors cost one chain read. Bundled into api/_gen/server.mjs for the Vercel functions; the local dev
// server imports it directly.
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { OnlinePumpSdk, PUMP_SDK, bondingCurvePda, feeSharingConfigPda } from './pump.mjs';
import { upstreamFor } from './rpc-lib.mjs';
import { buildScore, sigsSince, readTxs } from './score-lib.mjs';
import { parseTrade } from './trades-lib.mjs';
import { tradeEventsFor } from './trade-events.mjs';
import { isPubkey, janusCreator, janusSplit } from './sol-lib.mjs';
import { pairOf } from './pairs.mjs';
import { janusTokenRoute } from './janus-token.mjs';
import { poolOf } from './coins-lib.mjs';
import { SOL_CONFIG as cfg } from './sol-config.mjs';

let global = null;
const connect = (env) => new Connection(upstreamFor(env, env.SOL_NET ?? cfg.net), 'confirmed');
async function pumpGlobal(conn) { global ??= await new OnlinePumpSdk(conn).fetchGlobal(); return global; }

// ---- scoreboard (a minute fresh)
const SCORE_MS = 60_000;
let last = null, running = null;
export async function scoreNow(env = process.env) {
  if (last && Date.now() - last.at < SCORE_MS) return last;
  running ??= (async () => {
    const conn = connect(env);
    last = await buildScore({ conn, cfg, global: await pumpGlobal(conn), PublicKey });
    return last;
  })().finally(() => { running = null; });
  return running;
}

// ---- a coin's trade history for its chart (15 s fresh). Janus coins only, so nobody can spend the RPC on others.
const CHART_MS = 15_000, CHART_KEEP = 300;
const charts = new Map(), chartRuns = new Map();
export class NotJanus extends Error { constructor() { super('Not a Janus coin'); this.code = 'NOT_JANUS'; } }

export async function chartNow(mintStr, env = process.env) {
  if (!isPubkey(mintStr)) throw new NotJanus();
  const hit = charts.get(mintStr);
  if (hit && Date.now() - hit.at < CHART_MS) return hit;
  if (!chartRuns.has(mintStr)) chartRuns.set(mintStr, readChart(mintStr, env).then((d) => {
    charts.delete(mintStr); charts.set(mintStr, d);
    if (charts.size > CHART_KEEP) charts.delete(charts.keys().next().value);
    return d;
  }).finally(() => chartRuns.delete(mintStr)));
  return chartRuns.get(mintStr);
}

async function readChart(mintStr, env) {
  const conn = connect(env), mint = new PublicKey(mintStr);
  const curvePk = bondingCurvePda(mint);
  const [scAcc, curveAcc] = await conn.getMultipleAccountsInfo([feeSharingConfigPda(mint), curvePk]);
  let sc = null; try { sc = scAcc && PUMP_SDK.decodeSharingConfig(scAcc); } catch { /* not a sharing config */ }
  if (!sc || !curveAcc || !janusCreator(sc, cfg)) throw new NotJanus();
  const curve = PUMP_SDK.decodeBondingCurve(curveAcc), g = await pumpGlobal(conn);
  const pair = pairOf(curve.quoteMint);
  if (!pair) throw new NotJanus();
  const n = (x) => Number(String(x ?? 0)), q = 10 ** pair.decimals;
  const supply = n(curve.tokenTotalSupply) / 1e6;
  const poolPk = curve.complete ? poolOf(mint, pair) : null;
  const poolSolVault = poolPk ? getAssociatedTokenAddressSync(new PublicKey(pair.mint), poolPk, true, new PublicKey(pair.program)).toBase58() : null;
  const curveVault = pair.stock ? getAssociatedTokenAddressSync(new PublicKey(pair.mint), curvePk, true, new PublicKey(pair.program)).toBase58() : null;
  const venues = await Promise.all([curvePk, poolPk].filter(Boolean).map((a) => sigsSince(conn, a, 0, { all: true })));
  const sigs = [...new Set(venues.flatMap((v) => v.sigs))];
  const txs = await readTxs(conn, sigs);
  const opts = { mint: mintStr, curve: curvePk.toBase58(), curveVault, poolSolVault, events: tradeEventsFor({ mint: mintStr, poolPk: poolPk?.toBase58() ?? null, quoteMint: pair.mint, decimals: pair.decimals }) };
  const trades = txs.map((tx) => parseTrade(tx, opts)).filter((t) => t && t.price != null)
    .map((t) => ({ sig: t.sig, time: t.time, price: t.price, side: t.side, launch: t.launch, sol: t.sol.toString(), trader: t.trader }));
  // The price before the first trade: the curve's starting reserves, at launch time (when the history reaches it).
  const s0 = n(curve.initialVirtualQuoteReserves) || n(g.initialVirtualSolReserves), t0 = n(g.initialVirtualTokenReserves);
  const curveHist = venues[0];
  const start = curveHist.complete && curveHist.first && t0 ? { t: curveHist.first, price: (s0 / q) / (t0 / 1e6) } : null;
  return { at: Date.now(), mint: mintStr, pair: pair.key, decimals: pair.decimals, supply, graduated: !!curve.complete, start, complete: venues.every((v) => v.complete), trades };
}

// ---- buyback & burn: the public books (a minute fresh) and the daily run
import { createHash, timingSafeEqual } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { loadJanusCoins, loadBotCoins } from './coins-lib.mjs';
import { ledgerNow, runBot, walletsOf, runReceipt } from './burn-bot.mjs';
import { RULES } from './burn-lib.mjs';
import { potNow, runPot } from './pot-bot.mjs';
import { holdersNow, runHolders } from './holders-bot.mjs';
import { treasuryNow, runTreasury } from './treasury-bot.mjs';
import { bearNow, runBear } from './bear-bot.mjs';
import { BEAR_RULES } from './bear-lib.mjs';
import { POT_RULES, weekOf, lastWeek, pickChampion } from './pot-lib.mjs';
import { coinTrades } from './score-lib.mjs';

// This week's standing so far (the pot's champion race), kept 10 minutes: it reads a week of trades.
const STANDING_MS = 600_000;
let standing = null, standingRun = null;
async function standingNow(conn, coins, now = Date.now()) {
  if (standing && now - standing.at < STANDING_MS) return standing;
  standingRun ??= (async () => {
    const week = weekOf(now), live = coins.filter((c) => c.side);
    const { champion, standing: s } = pickChampion(live, await coinTrades({ conn, coins: live, since: week.start, PublicKey }), cfg.janusMint ?? null);
    standing = { at: now, week: week.id, ends: week.end, bull: s.bull, bear: s.bear, lead: s.lead, top: s.top, champion };
    return standing;
  })().finally(() => { standingRun = null; });
  return standingRun;
}

const BOOKS_MS = 60_000;
let books = null, booksRun = null;
const s = (x) => String(x);
export async function burnsNow(env = process.env) {
  if (books && Date.now() - books.at < BOOKS_MS) return books;
  booksRun ??= (async () => {
    const conn = connect(env), coins = await loadBotCoins(conn, cfg, await pumpGlobal(conn)); // $JANUS too, once locked
    const [{ coins: led, rewards, runs }, pot, now, hold, tre, bear] = await Promise.all([ledgerNow({ conn, cfg, coins }), potNow({ conn, cfg }), standingNow(conn, coins).catch(() => null),
      holdersNow({ conn, cfg, coins }), treasuryNow({ conn, cfg, coins }), bearNow({ conn, cfg, coins }).catch(() => null)]);
    const sym = Object.fromEntries(coins.map((c) => [c.mint, c.symbol]));
    const w = walletsOf(cfg), addrs = Object.entries({ ...w, janus: cfg.janus, holders: cfg.holders ?? null, sideTreasury: cfg.sideTreasury ?? null }).filter(([, a]) => a);
    const bals = await conn.getMultipleAccountsInfo(addrs.map(([, a]) => new PublicKey(a)));
    const supplyOf = (c) => BigInt(Math.round((c.supply ?? 0) * 1e6));
    books = {
      at: Date.now(), net: cfg.net, janusMint: cfg.janusMint ?? null, bot: botStatus(env),
      wallets: Object.fromEntries(addrs.map(([k, a], i) => [k, { address: a, sol: (bals[i]?.lamports ?? 0) / 1e9 }])),
      rules: { startAfterHours: RULES.startAfterMs / 3600e3, janusStartAfterHours: RULES.janusStartAfterMs / 3600e3, minSol: Number(RULES.minLamports) / 1e9, maxBuysPerDay: RULES.chunks, janusSplit: { buyback: 40, pot: 35, treasury: 25 } },
      pot: {
        in: s(pot.in), now,
        rules: { sharePct: Number(POT_RULES.sharePct), rebateSol: Number(POT_RULES.rebateLamports) / 1e9, rebateMaxPct: Number(POT_RULES.rebateMaxPct), rebatesPerWallet: POT_RULES.rebatesPerWallet, rebateMinVolumeSol: POT_RULES.rebateMinVolumeSol, holdMin: Number(POT_RULES.holdMinRaw / 1_000_000n), championMinSol: Number(POT_RULES.championMinLamports) / 1e9 },
        lastWeek: lastWeek(Date.now()).id,
        weeks: Object.values(pot.weeks).sort((a, z) => (a.id < z.id ? 1 : -1)).slice(0, 12).map((w) => ({
          id: w.id,
          champion: w.champion ? { mint: w.champion.mint, symbol: sym[w.champion.mint] ?? null, spent: s(w.champion.spent), bought: s(w.champion.bought), burned: s(w.champion.burned) } : null,
          rebates: w.rebates.map((r) => ({ to: r.to, sol: s(r.lamports), sig: r.sig })),
        })),
        events: pot.events.slice(0, 40).map((e) => ({ kind: e.kind, week: e.week ?? null, mint: e.mint ?? null, symbol: e.mint ? sym[e.mint] ?? null : null, to: e.to ?? null, sig: e.sig, t: e.t, sol: s(e.sol), tokens: e.tokens != null ? s(e.tokens) : null })),
      },
      // Holder rewards and Side Treasuries, per coin (amounts: lamports, or the stock's smallest unit).
      holders: coins.filter((c) => c.holderBps > 0).map((c) => {
        const b = hold.coins[c.mint] ?? { in: 0n, swappedIn: 0n, paid: 0n, payouts: 0, recipients: 0, available: 0n, stockWaiting: 0n };
        return { mint: c.mint, symbol: c.symbol, pair: c.pair ?? 'SOL', decimals: c.decimals ?? 9, holderPct: c.holderBps / 100, in: s(b.in + b.swappedIn), paid: s(b.paid), payouts: b.payouts, recipients: b.recipients, waiting: s(b.available > 0n ? b.available : 0n), stockWaiting: s(b.stockWaiting),
          events: (b.events ?? []).slice(0, 40).map((e) => ({ kind: e.kind, sig: e.sig, t: e.t, sol: s(e.sol ?? 0n), stock: e.stock != null ? s(e.stock) : null, wallets: e.wallets ?? null })) };
      }),
      // Bear Side Treasuries: one SOL short shared by every Bear treasury coin, in units (micro-USD).
      bear: bearBooks(coins, bear),
      treasuries: coins.filter((c) => c.treasury && c.side !== 'bear').map((c) => {
        const b = tre.coins[c.mint] ?? { in: 0n, held: 0n, booked: 0n, costMicroUsd: 0n, spent: 0n, bought: 0n, burned: 0n };
        return { mint: c.mint, symbol: c.symbol, pair: c.pair, decimals: c.decimals, rate: c.rate ?? null, in: s(b.in), held: s(b.held), booked: s(b.booked), costMicroUsd: s(b.costMicroUsd), spent: s(b.spent), burned: s(b.burned),
          events: (b.events ?? []).slice(0, 40).map((e) => ({ kind: e.kind, sig: e.sig, t: e.t, stock: e.stock != null ? s(e.stock) : null, tokens: e.tokens != null ? s(e.tokens) : null, priceMicroUsd: e.priceMicroUsd != null ? s(e.priceMicroUsd) : null })) };
      }),
      // The daily run's receipts (newest first): when the bot ran, and what it did.
      runs: (runs ?? []).slice(0, 30).map((r) => ({ stage: r.stage, day: r.day, t: r.t, sig: r.sig, counts: r.counts })),
      rewards: { in: s(rewards.in), split: rewards.split.slice(-60).reverse().map((x) => ({ sig: x.sig, t: x.t, buyback: s(x.buyback), pot: s(x.pot), treasury: s(x.treasury) })) },
      coins: coins.map((c) => {
        const b = led[c.mint] ?? { in: 0n, spent: 0n, available: 0n, bought: 0n, burned: 0n, teamBurned: 0n, events: [] };
        // Amounts are in the coin's pair (decimals); rate turns its units into SOL for the page's all-coin totals.
        return { mint: c.mint, symbol: c.symbol, name: c.name, image: c.image ?? null, side: c.side ?? null, launchedAt: c.launchedAt, pair: c.pair ?? 'SOL', decimals: c.decimals ?? 9, rate: c.rate ?? null,
          in: s(b.in), spent: s(b.spent), waiting: s(b.available > 0n ? b.available : 0n), bought: s(b.bought), burned: s(b.burned), teamBurned: s(b.teamBurned), supply: s(supplyOf(c)),
          events: b.events.slice(0, 40).map((e) => ({ kind: e.kind, from: e.from ?? null, sig: e.sig, t: e.t, sol: s(e.sol), tokens: e.tokens != null ? s(e.tokens) : null })) };
      }),
    };
    return books;
  })().finally(() => { booksRun = null; });
  return booksRun;
}

function bearBooks(coins, bear) {
  const sh = bear?.short ?? null, total = bear?.units ?? 0n;
  return {
    rules: { gainPct: BEAR_RULES.gainPct, minGainUsd: Number(BEAR_RULES.minGainMicroUsd) / 1e6, stopPct: BEAR_RULES.stopPct, leverage: 1 },
    short: sh ? { size: s(sh.short.size), value: s(sh.short.value), entry: sh.pos?.sizeUsd ? s(sh.pos.price) : null, solPrice: s(sh.solPrice), borrow: s(sh.short.borrow),
      idle: s(sh.idle), pending: s(sh.pending), nav: s(sh.nav), stop: sh.stop?.triggerPrice != null ? s(sh.stop.triggerPrice) : null } : null,
    units: s(total), stops: (bear?.stops ?? []).slice(0, 20).map((x) => ({ t: x.t, sig: x.sig, usd: s(x.usd) })),
    coins: coins.filter((c) => c.treasury && c.side === 'bear').map((c) => {
      const b = bear?.coins?.[c.mint] ?? { in: 0n, funded: 0n, costMicroUsd: 0n, units: 0n, takenMicroUsd: 0n, bought: 0n, burned: 0n, events: [] };
      const value = sh && total > 0n ? (b.units * sh.nav) / total : 0n;
      return { mint: c.mint, symbol: c.symbol, pair: c.pair, decimals: c.decimals, in: s(b.in), funded: s(b.funded), cost: s(b.costMicroUsd), units: s(b.units), value: s(value), taken: s(b.takenMicroUsd), bought: s(b.bought), burned: s(b.burned),
        events: (b.events ?? []).slice(0, 40).map((e) => ({ kind: e.kind, sig: e.sig, t: e.t, pair: e.pair != null ? s(e.pair) : null, usd: e.usd != null ? s(e.usd) : null, tokens: e.tokens != null ? s(e.tokens) : null })) };
    }),
  };
}

// ---- launch check: one coin's setup, schedule and bot activity, for the check page (30 s fresh). Any mint may be
// asked about (the answer says why it is not on Janus), so it costs one batched read plus the shared books.
const CHECK_MS = 30_000, checks = new Map();
export async function checkNow(mintStr, env = process.env) {
  if (!isPubkey(mintStr)) throw new NotJanus();
  const hit = checks.get(mintStr);
  if (hit && Date.now() - hit.at < CHECK_MS) return hit;
  const conn = connect(env), mint = new PublicKey(mintStr);
  const [scAcc, curveAcc] = await conn.getMultipleAccountsInfo([feeSharingConfigPda(mint), bondingCurvePda(mint)]);
  let sc = null; try { sc = scAcc && PUMP_SDK.decodeSharingConfig(scAcc); } catch { /* not a sharing config */ }
  let curve = null; try { curve = curveAcc && PUMP_SDK.decodeBondingCurve(curveAcc); } catch { /* not a curve */ }
  const role = (a) => (a === cfg.janus ? 'janus' : a === cfg.burn ? 'burn' : a === cfg.sideTreasury ? 'sideTreasury' : a === cfg.holders ? 'holders' : a === cfg.rewards ? 'rewards' : 'creator');
  const split = sc ? { locked: !!sc.adminRevoked, janus: !!janusSplit(sc, cfg), token: janusTokenRoute(sc, cfg), shares: sc.shareholders.map((x) => ({ role: role(x.address.toBase58()), address: x.address.toBase58(), bps: Number(x.shareBps) })) } : null;
  const b = await burnsNow(env);
  const pick = (list) => list.find((x) => x.mint === mintStr) ?? null;
  const out = {
    at: Date.now(), net: cfg.net, mint: mintStr, janusToken: !!cfg.janusMint && mintStr === cfg.janusMint, bot: b.bot, rules: b.rules, runs: b.runs,
    curve: curve ? { complete: !!curve.complete, pair: pairOf(curve.quoteMint)?.key ?? null, creatorFeeWaiting: String(curve.creatorFee ?? 0) } : null,
    split, coin: pick(b.coins), holders: pick(b.holders), treasury: pick(b.treasuries), bear: pick(b.bear?.coins ?? []), bearShort: b.bear?.short ?? null, bearRules: b.bear?.rules ?? null,
    wallets: Object.fromEntries(Object.entries(b.wallets).map(([k, w]) => [k, w.address])),
  };
  checks.set(mintStr, out);
  if (checks.size > 200) checks.delete(checks.keys().next().value);
  return out;
}

// The hour (UTC) of today's run, from the date and a secret: random-looking, unknown to anyone without the secret.
export const runHour = (day, secret) => createHash('sha256').update(day + ':' + secret).digest()[0] % 24;
// A key as Phantom exports it (one base58 string) or as a key file holds it (a JSON list of 64 numbers).
export function keyFrom(v) {
  const t = String(v ?? '').trim().replace(/^["']|["']$/g, '').trim(); // pasted with quotes is fine too
  if (!t) return null;
  try { return Keypair.fromSecretKey(t.startsWith('[') ? Uint8Array.from(JSON.parse(t)) : bs58.decode(t)); }
  catch { throw Object.assign(new Error('A wallet key in the settings is not readable'), { code: 'BAD_KEY' }); }
}

// Whether the bot is set up, as yes/no only: never a key, never part of one.
export function botStatus(env = process.env) {
  // ok | missing | other-wallet | phrase (a recovery phrase, not a private key) | unreadable
  const check = (v, addr) => {
    if (!String(v ?? '').trim()) return 'missing';
    if (/\s/.test(String(v).trim())) return 'phrase';
    try { return keyFrom(v).publicKey.toBase58() === addr ? 'ok' : 'other-wallet'; } catch { return 'unreadable'; }
  };
  const burn = check(env.BURN_KEY, cfg.burn), rewards = check(env.REWARDS_KEY, cfg.rewards), pot = check(env.POT_KEY, cfg.pot);
  const holders = cfg.holders ? check(env.HOLDERS_KEY, cfg.holders) : 'not used', treasury = cfg.sideTreasury ? check(env.TREASURY_KEY, cfg.sideTreasury) : 'not used';
  return { secret: !!env.CRON_SECRET, burnKey: burn, rewardsKey: rewards, potKey: pot, holdersKey: holders, treasuryKey: treasury, ready: !!env.CRON_SECRET && burn === 'ok' };
}
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Stage two of the daily run: holder rewards and Side Treasuries. No error text: it could carry the RPC address.
// The run's receipt, signed by the burn wallet; skipped when its key is unreadable.
async function receipt(conn, env, stage, day, counts) {
  let kp; try { kp = keyFrom(env.BURN_KEY); } catch { return null; }
  return kp ? runReceipt(conn, kp, stage, day, counts) : null;
}

async function stageTwo(env, now) {
  const conn = connect(env);
  let holders = null, treasury = null, all = null;
  const coinsNow = async () => (all ??= await loadJanusCoins(conn, cfg, await pumpGlobal(conn)));
  if (env.HOLDERS_KEY && cfg.holders) {
    try { const r = await runHolders({ conn, cfg, key: keyFrom(env.HOLDERS_KEY), coins: await coinsNow() }); holders = { swaps: r.swaps.length, payouts: r.payouts.length, errors: r.errors.map((e) => e.step) }; }
    catch { holders = { errors: ['holders'] }; }
  }
  if (env.TREASURY_KEY && cfg.sideTreasury) {
    try { const r = await runTreasury({ conn, cfg, key: keyFrom(env.TREASURY_KEY), coins: await coinsNow() }); treasury = { booked: r.booked.length, buys: r.buys.length, burns: r.burns.length, errors: r.errors.map((e) => e.step) }; }
    catch { treasury = { errors: ['treasury'] }; }
  }
  await receipt(conn, env, 2, new Date(now - 36e5).toISOString().slice(0, 10), {
    holders: holders?.payouts ?? 0, booked: treasury?.booked ?? 0, buys: treasury?.buys ?? 0, errors: (holders?.errors?.length ?? 0) + (treasury?.errors?.length ?? 0) });
  books = null;
  return { holders, treasury };
}

// Stage three, two hours after the secret hour: Bear Side Treasuries (swaps and the SOL short; the keeper fills
// orders in seconds, so this gets a run of its own). No error text.
async function stageThree(env, now) {
  const conn = connect(env), started = Date.now();
  let bear = null;
  if (env.TREASURY_KEY && cfg.sideTreasury) {
    try {
      const r = await runBear({ conn, cfg, key: keyFrom(env.TREASURY_KEY), coins: await loadJanusCoins(conn, cfg, await pumpGlobal(conn)), started });
      bear = { coins: r.coins, funds: r.funds.length, takes: r.takes.length, burns: r.burns.length, shorts: r.shorts.length, stop: !!r.stop, errors: r.errors.map((e) => e.step) };
    } catch { bear = { errors: ['bear'] }; }
  }
  if (bear && (bear.coins || bear.errors.length)) // a receipt only once there are Bear treasury coins
    await receipt(conn, env, 3, new Date(now - 72e5).toISOString().slice(0, 10), { funds: bear.funds ?? 0, takes: bear.takes ?? 0, burns: bear.burns ?? 0, shorts: bear.shorts ?? 0, errors: bear.errors.length });
  books = null;
  return { bear };
}

// Called by the scheduler every hour; acts only in today's secret hour. Needs CRON_SECRET and BURN_KEY set.
export async function burnRun({ auth = '', env = process.env, now = Date.now() } = {}) {
  if (!env.CRON_SECRET || !same(auth, 'Bearer ' + env.CRON_SECRET)) return { status: 401, body: { error: 'Not allowed' } };
  if (!env.BURN_KEY) return { status: 503, body: { error: 'Not set up', reason: 'NO_BURN_KEY' } };
  const d = new Date(now), day = d.toISOString().slice(0, 10), hour = runHour(day, env.CRON_SECRET);
  // Two stages, to stay inside the function's time limit: buybacks and the pot in the day's secret hour, then holder
  // rewards and Bull Side Treasuries the hour after (once the payouts have filled their wallets), then Bear Side
  // Treasuries the hour after that.
  const prev = new Date(now - 36e5), second = prev.getUTCHours() === runHour(prev.toISOString().slice(0, 10), env.CRON_SECRET);
  if (second) return { status: 200, body: { ran: true, stage: 2, ...(await stageTwo(env, now)) } };
  const prev2 = new Date(now - 72e5), third = prev2.getUTCHours() === runHour(prev2.toISOString().slice(0, 10), env.CRON_SECRET);
  if (third) return { status: 200, body: { ran: true, stage: 3, ...(await stageThree(env, now)) } };
  if (d.getUTCHours() !== hour) return { status: 200, body: { ran: false, why: 'Not this hour' } };
  const conn = connect(env);
  const report = await runBot({ conn, cfg, keys: { burn: keyFrom(env.BURN_KEY), rewards: keyFrom(env.REWARDS_KEY) }, now, gapMs: [1000, 4000] });
  // The community pot: pays the week that last ended, once (it checks its own books), if its key is set.
  let pot = null;
  if (env.POT_KEY && cfg.pot) {
    try {
      const r = await runPot({ conn, cfg, key: keyFrom(env.POT_KEY), coins: await loadJanusCoins(conn, cfg, await pumpGlobal(conn)), now, gapMs: [1000, 4000] });
      pot = { week: r.week, rebates: r.rebates.length, buys: r.buys.length, burns: r.burns.length, errors: r.errors.map((e) => e.step) };
    } catch { pot = { errors: ['pot'] }; } // no error text: it could carry the RPC address
  }
  await receipt(conn, env, 1, day, { paid: report.paid.length, buys: report.buys.length, burns: report.burns.length, pot: (pot?.rebates ?? 0) + (pot?.buys ?? 0), errors: report.errors.length + (pot?.errors?.length ?? 0) });
  books = null;
  return { status: 200, body: { ran: true, paid: report.paid.length, buys: report.buys.length, burns: report.burns.length, errors: report.errors.map((e) => e.step), pot } };
}
