import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceFromSqrt, tradeFees, solRefusal } from '../src/sol/sol-lib.mjs';

test('price from sqrt price matches the Meteora SDK on the devnet pool', () => {
  // SDK getPriceFromSqrtPrice gave 3.0091505307853167735e-8 SOL per token for this sqrtPrice (6-decimal coin, SOL quote).
  const p = priceFromSqrt('101190951425363419', 6, 9);
  assert.ok(Math.abs(p / 3.0091505307853167735e-8 - 1) < 1e-9);
});

test('trade fee split: 1% of 0.1 SOL, creator 60%', () => {
  const f = tradeFees({ tradingFee: '800000', protocolFee: '200000' }, 60);
  assert.deepEqual(f, { total: 1000000n, meteora: 200000n, creator: 480000n, janus: 320000n });
});

test('refusals read in plain language', () => {
  assert.match(solRefusal({ code: 4001, message: 'User rejected the request.' }), /cancelled/);
  assert.match(solRefusal(new Error('Transaction simulation failed: custom program error: 0x1772')), /slippage/);
  assert.match(solRefusal(new Error('Attempt to debit an account but found no record of a prior credit.')), /Not enough SOL/);
  assert.match(solRefusal(new Error('block height exceeded')), /expired/);
  assert.match(solRefusal(new Error('custom program error: 0x177d')), /graduated/);
  assert.match(solRefusal(new Error('weird')), /did not go through/);
});
