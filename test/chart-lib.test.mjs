import test from 'node:test';
import assert from 'node:assert/strict';
import { chartSeries, inRange, niceTicks } from '../src/sol/chart-lib.mjs';
import { parseTrade } from '../src/sol/trades-lib.mjs';

const tr = (sig, time, price, side = 'buy', extra = {}) => ({ sig, time, price, side, sol: 100_000_000n, trader: 'T', ...extra });

test('series: oldest first, no repeats, start point, launch marked, skips trades without a price', () => {
  const s = chartSeries({ supply: 1e9, start: { t: 1, price: 2.8e-8 }, trades: [tr('b', 30, 5e-10), tr('a', 20, 3e-10, 'buy', { launch: true }), tr('b', 30, 5e-10), tr('c', 40, null)] });
  assert.deepEqual(s.map((p) => [p.t, p.side]), [[1, 'start'], [20, 'launch'], [30, 'buy']]);
  assert.ok(Math.abs(s[2].mcap - 0.5) < 1e-12); assert.equal(s[2].sol, 0.1);
});

test('range: carries the value in from before the window and holds it to now', () => {
  const pts = [{ t: 10, mcap: 1 }, { t: 20, mcap: 2 }, { t: 30, mcap: 3 }];
  assert.deepEqual(inRange(pts, 25, 40).map((p) => [p.t, p.mcap]), [[25, 2], [30, 3], [40, 3]]);
  assert.deepEqual(inRange(pts, null, 40).map((p) => p.t), [10, 20, 30, 40]);
  assert.deepEqual(inRange([], 5, 40), []);
});

test('ticks: clean steps that cover the data', () => {
  for (const [lo, hi] of [[0.28, 0.52], [0.0001, 0.0037], [12, 940]]) {
    const t = niceTicks(lo, hi), step = t[1] - t[0];
    assert.ok(t[0] <= lo && t.at(-1) >= hi, 'covers the data');
    assert.ok(t.length >= 3 && t.length <= 8, 'a readable number of ticks');
    assert.ok([1, 2, 5].some((m) => Math.abs(step / 10 ** Math.floor(Math.log10(step)) - m) < 1e-6), 'a 1, 2 or 5 step');
  }
  assert.deepEqual(niceTicks(0, 87), [0, 20, 40, 60, 80, 100]);
  const flat = niceTicks(0.5, 0.5); assert.ok(flat[0] <= 0.5 && flat.at(-1) >= 0.5);
});

test('a trade carries the price from its record', () => {
  const tx = { blockTime: 5, transaction: { signatures: ['s'], message: { accountKeys: ['T', 'C'] } },
    meta: { err: null, logMessages: [], preBalances: [0, 0], postBalances: [0, 0], preTokenBalances: [], postTokenBalances: [{ mint: 'M', owner: 'T', uiTokenAmount: { amount: '10' } }] } };
  const t = parseTrade(tx, { mint: 'M', curve: 'C', events: () => [{ mint: 'M', user: 'T', sol: 7n, price: 4e-10 }] });
  assert.equal(t.price, 4e-10); assert.equal(t.sol, 7n);
});
