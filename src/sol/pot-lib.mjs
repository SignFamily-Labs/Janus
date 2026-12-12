// The community pot's weekly payouts: the rules, the week, the champion, who gets a launch rebate, the plan, and the
// books, read straight from the chain. Pure: the bot (pot-bot) and the public page use the same reading.
//
// Each week (Monday 00:00 to Monday 00:00 UTC), once it has ended, the pot uses half of what it holds:
//   - Launch rebates: a launch's cost back (0.01 SOL; launching costs less) to a wallet holding at least 100,000 $JANUS
//     that launched a coin that week which others traded at least 0.5 SOL of. Up to 3 coins a wallet; rebates take at
//     most a quarter of the week's half.
//   - Champion burn: the rest buys the top coin (most SOL traded) of the side that traded more SOL that week, and
//     burns it. Below 0.05 SOL, or with the sides level, it rolls over.
// Memos tie every move to its week: "janus:rebate <week> <mints…>", "janus:champion <week> <mint>" (each buy) and
// "janus:champion-burn <week> <mint>". The week is named by its Monday, e.g. 2026-12-07.
import { tallySides } from './score-lib.mjs';
import { memosOf, keysOf, delta, burnsIn, boughtIn } from './burn-lib.mjs';

export const POT_RULES = {
  sharePct: 50n, // of the pot's SOL above the reserve, used each week; the rest carries over
  reserveLamports: 10_000_000n, // kept for network fees and a token account's rent
  championMinLamports: 50_000_000n, // below 0.05 SOL left for the champion, it rolls over
  chunks: 3, // the champion buy is split into up to this many buys...
  chunkMinLamports: 50_000_000n, // ...of at least 0.05 SOL each
  rebateLamports: 10_000_000n, // a launch's cost back
  rebateMaxPct: 25n, // of the week's budget
  rebatesPerWallet: 3,
  rebateMinVolumeSol: 0.5, // SOL traded in the coin that week by wallets other than its launcher and fee wallet
  holdMinRaw: 100_000n * 1_000_000n, // 100,000 $JANUS (6 decimals)
};

const DAY = 864e5, WEEK = 7 * DAY;
// The week (Monday 00:00 UTC to the next) holding the time ms: { id, start, end }.
export function weekOf(ms) {
  const d = new Date(ms), back = (d.getUTCDay() + 6) % 7;
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - back * DAY;
  return { id: new Date(start).toISOString().slice(0, 10), start, end: start + WEEK };
}
// The last week that has ended.
export const lastWeek = (now) => weekOf(weekOf(now).start - 1);

// The week's champion: the top coin of the side that traded more SOL (level within 1%: none). coins: Janus coins
// (with side); trades: that week's trades.
export function pickChampion(coins, trades, janusMint = null) {
  const { sides, lead } = tallySides(coins.filter((c) => c.side && c.mint !== janusMint), trades);
  const standing = { bull: sides.bull.volume, bear: sides.bear.volume, lead, top: { bull: sides.bull.top, bear: sides.bear.top } };
  if (!lead || !sides[lead].top) return { champion: null, standing };
  const t = sides[lead].top;
  return { champion: { side: lead, mint: t.mint, symbol: t.symbol, name: t.name, volume: t.volume }, standing };
}

// Who gets a launch rebate for the week, in launch order. launchers: { [mint]: wallet that paid for the launch };
// holdings: { [wallet]: raw $JANUS held }. No rebates before $JANUS exists.
export function rebatesFor({ coins, trades, week, launchers, holdings, janusMint, rules = POT_RULES }) {
  if (!janusMint) return [];
  const per = new Map(), out = [];
  const fresh = coins.filter((c) => c.mint !== janusMint && c.launchedAt >= week.start && c.launchedAt < week.end).sort((a, b) => a.launchedAt - b.launchedAt);
  for (const c of fresh) {
    const who = launchers[c.mint];
    if (!who || (holdings[who] ?? 0n) < rules.holdMinRaw) continue;
    const others = trades.filter((t) => t.mint === c.mint && t.trader !== who && t.trader !== c.creator && t.time >= week.start && t.time < week.end)
      .reduce((s, t) => s + (Number(t.sol) / 10 ** (c.decimals ?? 9)) * (c.rate ?? 0), 0);
    if (others < rules.rebateMinVolumeSol) continue;
    const n = per.get(who) ?? 0;
    if (n >= rules.rebatesPerWallet) continue;
    per.set(who, n + 1);
    out.push({ mint: c.mint, symbol: c.symbol, to: who, lamports: rules.rebateLamports });
  }
  return out;
}

// What to pay for the week. balance: the pot's lamports now; done: what this week already paid ({ rebates, champion }).
// Returns { budget, rebates, buys: [lamports], why } (why: the champion burn's reason to wait, if it waits).
export function planPot({ balance, rebates = [], champion = null, done = {}, rules = POT_RULES }) {
  const room = balance > rules.reserveLamports ? balance - rules.reserveLamports : 0n;
  const budget = (room * rules.sharePct) / 100n, cap = (budget * rules.rebateMaxPct) / 100n;
  const paid = [];
  let used = 0n;
  if (!done.rebates) for (const r of rebates) { if (used + r.lamports > cap) break; paid.push(r); used += r.lamports; }
  const left = budget - used;
  let why = '', buys = [];
  if (done.champion) why = 'This week’s champion burn is done.';
  else if (!champion) why = 'Neither side led the week: the pot rolls over.';
  else if (left < rules.championMinLamports) why = 'Less than 0.05 SOL for the champion burn: the pot rolls over.';
  else {
    const n = BigInt(Math.max(1, Math.min(rules.chunks, Number(left / rules.chunkMinLamports))));
    const each = left / n;
    buys = Array.from({ length: Number(n) }, (_, i) => (i === Number(n) - 1 ? left - each * (n - 1n) : each));
  }
  return { budget, rebates: paid, buys, why };
}

// The pot's books from its transactions (any order, repeats fine). pot: the pot wallet.
// Returns { in, weeks: { [id]: { id, champion: { mint, spent, bought, burned } | null, rebates: [{ to, lamports, sig }] } },
// events: newest first }.
export function readPot(txs, { pot }) {
  const seen = new Set(), weeks = {}, events = [];
  let got = 0n;
  const wk = (id) => (weeks[id] ??= { id, champion: null, rebates: [] });
  for (const tx of [...txs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0))) {
    const sig = tx.transaction.signatures[0];
    if (seen.has(sig) || tx.meta?.err) continue;
    seen.add(sig);
    const t = (tx.blockTime ?? 0) * 1000;
    for (const m of memosOf(tx)) {
      let g;
      if ((g = m.match(/^janus:champion (\S+) (\S+)$/))) {
        const w = wk(g[1]), used = -delta(tx, pot), bought = boughtIn(tx, g[2], pot);
        w.champion ??= { mint: g[2], spent: 0n, bought: 0n, burned: 0n };
        w.champion.spent += used; w.champion.bought += bought;
        events.push({ kind: 'champion', week: g[1], mint: g[2], sig, t, sol: used, tokens: bought });
      } else if ((g = m.match(/^janus:champion-burn (\S+) (\S+)$/))) {
        const w = wk(g[1]), n = burnsIn(tx, g[2], pot);
        w.champion ??= { mint: g[2], spent: 0n, bought: 0n, burned: 0n };
        w.champion.burned += n; w.champion.spent += -delta(tx, pot);
        events.push({ kind: 'champion-burn', week: g[1], mint: g[2], sig, t, sol: -delta(tx, pot), tokens: n });
      } else if ((g = m.match(/^janus:rebate (\S+)(?: (.*))?$/))) {
        const w = wk(g[1]), mints = (g[2] ?? '').split(' ').filter(Boolean);
        for (const k of new Set(keysOf(tx))) {
          const d = k === pot ? 0n : delta(tx, k);
          if (d > 0n) { w.rebates.push({ to: k, lamports: d, sig }); events.push({ kind: 'rebate', week: g[1], to: k, sig, t, sol: d, mints }); }
        }
      } else if (m === 'janus:split') {
        const d = delta(tx, pot);
        if (d > 0n) { got += d; events.push({ kind: 'in', sig, t, sol: d }); }
      }
    }
  }
  return { in: got, weeks, events: events.reverse() };
}
