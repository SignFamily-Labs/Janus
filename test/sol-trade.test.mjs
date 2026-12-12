import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curveStats, solRefusal } from '../src/sol/sol-lib.mjs';

// Mainnet-style settings: 1,073,000,000 virtual tokens, 30 virtual SOL, 793,100,000 real tokens. (Devnet starts at 0.3 SOL.)
const G = { initialVirtualTokenReserves: '1073000000000000', initialVirtualSolReserves: '30000000000', initialRealTokenReserves: '793100000000000' };

test('a fresh curve: price, market cap, graduation goal', () => {
  const s = curveStats({ virtualQuoteReserves: '30000000000', virtualTokenReserves: '1073000000000000', realTokenReserves: '793100000000000', realQuoteReserves: '0', tokenTotalSupply: '1000000000000000', complete: false }, G);
  assert.ok(Math.abs(s.price - 30 / 1.073e9) < 1e-15);
  assert.ok(Math.abs(s.mcap - 27.958) < 0.01);
  assert.ok(Math.abs(s.goal - 85.005) < 0.01); // SOL it takes to buy every curve token
  assert.equal(s.progress, 0);
  assert.equal(s.graduated, false);
  // Global's quote-reserve field (for token-quoted curves) must not leak into a SOL curve.
  assert.ok(Math.abs(curveStats({ virtualQuoteReserves: '300000000', virtualTokenReserves: '1073000000000000', realTokenReserves: '793100000000000', tokenTotalSupply: '1000000000000000' }, { ...G, initialVirtualSolReserves: '300000000', initialVirtualQuoteReserves: '4292000' }).goal - 0.85) < 0.001);
});

test('progress follows the tokens sold, and a complete curve is graduated', () => {
  const half = curveStats({ virtualQuoteReserves: '1', virtualTokenReserves: '1', realTokenReserves: '396550000000000', tokenTotalSupply: '1000000000000000', complete: false }, G);
  assert.equal(half.progress, 0.5);
  const done = curveStats({ virtualQuoteReserves: '1', virtualTokenReserves: '1', realTokenReserves: '0', tokenTotalSupply: '1000000000000000', complete: true }, G);
  assert.equal(done.progress, 1);
  assert.equal(done.graduated, true);
});

test('refusals read in plain language', () => {
  assert.match(solRefusal({ code: 4001, message: 'User rejected the request.' }), /cancelled/);
  assert.match(solRefusal(new Error('Transaction simulation failed: custom program error: 0x1772')), /slippage/);
  assert.match(solRefusal(new Error('custom program error: 0x1773')), /slippage/);
  assert.match(solRefusal(new Error('Attempt to debit an account but found no record of a prior credit.')), /Not enough SOL/);
  assert.match(solRefusal(new Error('block height exceeded')), /expired/);
  assert.match(solRefusal(new Error('custom program error: 0x1775')), /graduated/);
  assert.match(solRefusal(new Error('weird')), /did not go through/);
});
