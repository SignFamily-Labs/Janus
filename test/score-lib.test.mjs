import test from 'node:test';
import assert from 'node:assert/strict';
import { tallySides } from '../src/sol/score-lib.mjs';

const coins = [
  { mint: 'B1', symbol: 'BULLA', name: 'Bull A', side: 'bull', mcap: 10, graduated: false },
  { mint: 'B2', symbol: 'BULLB', name: 'Bull B', side: 'bull', mcap: 30, graduated: true },
  { mint: 'R1', symbol: 'BEARA', name: 'Bear A', side: 'bear', mcap: 5, graduated: false },
  { mint: 'X', symbol: 'NONE', name: 'No side', side: null, mcap: 99 },
];
const t = (mint, side, sol, trader) => ({ mint, side, sol: BigInt(Math.round(sol * 1e9)), trader, time: 1 });

test('adds up each side and picks the busier one', () => {
  const { sides, lead } = tallySides(coins, [
    t('B1', 'buy', 1, 'a'), t('B1', 'sell', 0.4, 'a'), t('B2', 'buy', 2, 'b'),
    t('R1', 'buy', 0.5, 'c'), t('R1', 'buy', 0.25, 'd'), t('X', 'buy', 50, 'e'),
  ]);
  assert.equal(sides.bull.coins, 2); assert.equal(sides.bull.graduated, 1); assert.equal(sides.bull.mcap, 40);
  assert.equal(sides.bull.buys, 2); assert.equal(sides.bull.sells, 1); assert.equal(sides.bull.traders, 2);
  assert.ok(Math.abs(sides.bull.volume - 3.4) < 1e-9); assert.ok(Math.abs(sides.bull.netIn - 2.6) < 1e-9);
  assert.equal(sides.bull.top.symbol, 'BULLB');
  assert.equal(sides.bear.traders, 2); assert.ok(Math.abs(sides.bear.volume - 0.75) < 1e-9);
  assert.equal(lead, 'bull');
});

test('no trades, or nearly equal volume, is level', () => {
  assert.equal(tallySides(coins, []).lead, null);
  assert.equal(tallySides(coins, []).sides.bear.top, null);
  assert.equal(tallySides(coins, [t('B1', 'buy', 1, 'a'), t('R1', 'buy', 0.995, 'b')]).lead, null);
});

test('sells count toward volume but take SOL out', () => {
  const { sides, lead } = tallySides(coins, [t('R1', 'sell', 2, 'a'), t('B1', 'buy', 1, 'b')]);
  assert.equal(sides.bear.netIn, -2); assert.equal(sides.bear.volume, 2); assert.equal(lead, 'bear');
});

test('server network settings match the pages’ sol.json', async () => {
  const { readFileSync } = await import('node:fs');
  const { SOL_CONFIG } = await import('../src/sol/sol-config.mjs');
  assert.deepEqual(SOL_CONFIG, JSON.parse(readFileSync(new URL('../site/sol.json', import.meta.url), 'utf8')));
});
