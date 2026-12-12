// The community pot: the week, the champion, launch rebates, the weekly plan, and the pot's books.
import test from 'node:test';
import assert from 'node:assert/strict';
import { POT_RULES, weekOf, lastWeek, pickChampion, rebatesFor, planPot, readPot } from '../src/sol/pot-lib.mjs';

const DAY = 864e5;
const at = (iso) => Date.parse(iso);

test('weeks run Monday 00:00 to Monday 00:00 UTC, named by their Monday', () => {
  const w = weekOf(at('2026-12-12T15:00:00Z')); // a Saturday
  assert.equal(w.id, '2026-12-07');
  assert.equal(w.start, at('2026-12-07T00:00:00Z'));
  assert.equal(w.end, at('2026-12-14T00:00:00Z'));
  assert.equal(weekOf(at('2026-12-14T00:00:00Z')).id, '2026-12-14'); // Monday midnight starts the new week
  assert.equal(weekOf(at('2026-12-13T23:59:59Z')).id, '2026-12-07'); // Sunday night is still the old one
  assert.equal(lastWeek(at('2026-12-14T09:00:00Z')).id, '2026-12-07');
  assert.equal(lastWeek(at('2026-12-12T09:00:00Z')).id, '2026-11-30');
  assert.equal(weekOf(at('2027-01-01T12:00:00Z')).id, '2026-12-28'); // across the year end
});

const coin = (mint, side, extra = {}) => ({ mint, side, symbol: mint, name: mint, mcap: 1, ...extra });
const tr = (mint, sol, trader = 'x', time = 0, side = 'buy') => ({ mint, side, sol: BigInt(sol), trader, time });

test('champion: the top coin of the side that traded more SOL; level sides have none', () => {
  const coins = [coin('B1', 'bull'), coin('B2', 'bull'), coin('R1', 'bear'), coin('J', null)];
  let r = pickChampion(coins, [tr('B1', 1e9), tr('B2', 2e9), tr('R1', 2.5e9)]);
  assert.equal(r.champion.mint, 'B2'); assert.equal(r.champion.side, 'bull');
  assert.equal(r.standing.bull, 3); assert.equal(r.standing.bear, 2.5);
  r = pickChampion(coins, [tr('B1', 1e9), tr('R1', 1.005e9)]);
  assert.equal(r.champion, null); // within 1%
  assert.equal(pickChampion(coins, []).champion, null);
  // $JANUS never runs for champion, even with a side
  r = pickChampion([...coins, coin('JAN', 'bear')], [tr('B1', 1e9), tr('JAN', 9e9)], 'JAN');
  assert.equal(r.champion.mint, 'B1');
});

test('rebates: holders who launched a coin that others traded, in launch order, capped per wallet', () => {
  const week = weekOf(at('2026-12-08T00:00:00Z')), t0 = week.start + DAY;
  const L = (mint, k, extra = {}) => coin(mint, 'bull', { launchedAt: t0 + k, creator: 'fee-' + mint, decimals: 9, rate: 1, ...extra });
  const coins = [L('A', 1), L('B', 2), L('C', 3), L('D', 4), L('E', 5), L('OLD', -2 * DAY), L('LOW', 6), L('SELF', 7), L('NVDA', 8, { decimals: 8, rate: 2 })];
  const launchers = { A: 'w1', B: 'w1', C: 'w1', D: 'w1', E: 'w2', OLD: 'w3', LOW: 'w4', SELF: 'w5', NVDA: 'w6' };
  const holdings = { w1: POT_RULES.holdMinRaw, w2: POT_RULES.holdMinRaw - 1n, w3: POT_RULES.holdMinRaw, w4: POT_RULES.holdMinRaw, w5: POT_RULES.holdMinRaw, w6: POT_RULES.holdMinRaw };
  const trades = [
    ...['A', 'B', 'C', 'D', 'E', 'OLD'].map((m) => tr(m, 0.5e9, 'buyer', t0 + 10)),
    tr('LOW', 0.49e9, 'buyer', t0 + 10),
    tr('SELF', 5e9, 'w5', t0 + 10), tr('SELF', 5e9, 'fee-SELF', t0 + 10), // only its launcher and fee wallet: no rebate
    tr('NVDA', 0.25e8, 'buyer', t0 + 10), // 0.25 NVDAx at 2 SOL = 0.5 SOL
    tr('LOW', 9e9, 'buyer', week.end + 1), // after the week: does not count
  ];
  const r = rebatesFor({ coins, trades, week, launchers, holdings, janusMint: 'JAN' });
  assert.deepEqual(r.map((x) => x.mint), ['A', 'B', 'C', 'NVDA']); // w1's 4th coin over the cap; w2 holds too little
  assert.ok(r.every((x) => x.lamports === POT_RULES.rebateLamports));
  assert.equal(r[0].to, 'w1');
  assert.deepEqual(rebatesFor({ coins, trades, week, launchers, holdings, janusMint: null }), []); // none before $JANUS
});

test('plan: half the pot above the reserve; rebates capped at a quarter; the rest to the champion', () => {
  const champion = { mint: 'B2', side: 'bull' };
  const reb = (n) => Array.from({ length: n }, (_, i) => ({ mint: 'm' + i, to: 'w' + i, lamports: 10_000_000n }));
  // 1.01 SOL: 1 SOL above the reserve, 0.5 budget, rebates up to 0.125
  let p = planPot({ balance: 1_010_000_000n, rebates: reb(20), champion });
  assert.equal(p.budget, 500_000_000n);
  assert.equal(p.rebates.length, 12);
  const left = 500_000_000n - 120_000_000n;
  assert.equal(p.buys.reduce((a, b) => a + b, 0n), left);
  assert.equal(p.buys.length, 3);
  // too little for the champion: rolls over; rebates still paid
  p = planPot({ balance: 120_000_000n, rebates: reb(1), champion });
  assert.equal(p.budget, 55_000_000n); assert.equal(p.rebates.length, 1); assert.deepEqual(p.buys, []); assert.match(p.why, /rolls over/);
  // no champion
  p = planPot({ balance: 1_010_000_000n, champion: null });
  assert.deepEqual(p.buys, []); assert.match(p.why, /Neither side/);
  // already paid this week
  p = planPot({ balance: 1_010_000_000n, rebates: reb(2), champion, done: { rebates: true, champion: true } });
  assert.deepEqual(p.rebates, []); assert.deepEqual(p.buys, []);
  // a nearly empty pot spends nothing
  p = planPot({ balance: 5_000_000n, rebates: reb(1), champion });
  assert.equal(p.budget, 0n); assert.deepEqual(p.rebates, []); assert.deepEqual(p.buys, []);
});

// A minimal parsed transaction.
let n = 0;
function tx({ t, bal = {}, memo, tok, ixs = [] }) {
  const keys = Object.keys(bal);
  const tb = (w) => (tok ? [{ mint: tok.mint, owner: 'POT', uiTokenAmount: { amount: String(tok[w]) } }] : []);
  return { blockTime: t, transaction: { signatures: ['p' + ++n], message: { accountKeys: keys.map((k) => ({ pubkey: k })), instructions: [...(memo ? [{ program: 'spl-memo', parsed: memo }] : []), ...ixs] } },
    meta: { err: null, logMessages: [], preBalances: keys.map((k) => bal[k][0]), postBalances: keys.map((k) => bal[k][1]), preTokenBalances: tb('pre'), postTokenBalances: tb('post') } };
}

test('pot books: money in from the split, rebates, and the champion buy and burn, by week', () => {
  const txs = [
    tx({ t: 1, memo: 'janus:split', bal: { REW: [60e6, 0], BURN: [0, 10e6], POT: [0, 35e6], TRE: [0, 15e6] } }),
    tx({ t: 5, memo: 'janus:rebate 2026-12-07 A B', bal: { POT: [35e6, 14_995_000], w1: [0, 10e6], w2: [1, 10_000_001] } }),
    tx({ t: 6, memo: 'janus:champion 2026-12-07 B2', bal: { POT: [14_995_000, 4_000_000] }, tok: { mint: 'B2', pre: 0, post: 777 } }),
    tx({ t: 7, memo: 'janus:champion-burn 2026-12-07 B2', bal: { POT: [4_000_000, 6_030_000] }, ixs: [{ parsed: { type: 'burnChecked', info: { mint: 'B2', authority: 'POT', tokenAmount: { amount: '777' } } } }] }),
  ];
  const r = readPot([...txs, txs[1]], { pot: 'POT' }); // a repeat is counted once
  assert.equal(r.in, 35_000_000n);
  const w = r.weeks['2026-12-07'];
  assert.deepEqual(w.rebates.map((x) => [x.to, x.lamports]), [['w1', 10_000_000n], ['w2', 10_000_000n]]);
  assert.equal(w.champion.mint, 'B2');
  assert.equal(w.champion.bought, 777n); assert.equal(w.champion.burned, 777n);
  assert.equal(w.champion.spent, 10_995_000n - 2_030_000n); // the closed account's rent comes back
  assert.deepEqual(r.events.map((e) => e.kind), ['champion-burn', 'champion', 'rebate', 'rebate', 'in']);
  assert.deepEqual(r.events[2].mints, ['A', 'B']);
  // a burn by someone else, or a failed transaction, is not the pot's
  const other = tx({ t: 8, memo: 'janus:champion-burn 2026-12-07 B2', bal: { POT: [6_030_000, 6_030_000] }, ixs: [{ parsed: { type: 'burnChecked', info: { mint: 'B2', authority: 'SOMEONE', tokenAmount: { amount: '5' } } } }] });
  const failed = { ...tx({ t: 9, memo: 'janus:champion 2026-12-14 X', bal: { POT: [1, 0] } }) }; failed.meta.err = { x: 1 };
  const r2 = readPot([...txs, other, failed], { pot: 'POT' });
  assert.equal(r2.weeks['2026-12-07'].champion.burned, 777n);
  assert.equal(r2.weeks['2026-12-14'], undefined);
});
