import test from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, encodeAbiParameters } from 'viem';
import { poolKey, direction, minOut, parseAmount, formatAmount, refusal, DYNAMIC_FEE } from '../src/trade-lib.mjs';

const coin = { address: '0xb79453002902c9cc93a2dca437e5c6b5a76b91a4', quote: { address: '0x0000000000000000000000000000000000000000', decimals: 18 }, pool: { hook: '0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec', quoteIsCurrency0: true, tickSpacing: 200 } };

test('poolKey rebuilds the live pool id of the TEST coin', () => {
  const k = poolKey(coin);
  const id = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }], [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
  assert.equal(id, '0x0c9aa8a02dd7f2f62746109670d23723caa8760595f07c0a946d49f9322ab402');
  assert.equal(k.fee, DYNAMIC_FEE);
  const flipped = poolKey({ ...coin, quote: { address: '0xffffffffffffffffffffffffffffffffffffffff', decimals: 18 }, pool: { ...coin.pool, quoteIsCurrency0: false } });
  assert.equal(flipped.currency0, coin.address);
  assert.throws(() => poolKey({ address: coin.address }));
});

test('direction: buy spends the quote, sell spends the coin', () => {
  assert.deepEqual([direction(coin, 'buy').zeroForOne, direction(coin, 'sell').zeroForOne], [true, false]);
  const q1 = { ...coin, pool: { ...coin.pool, quoteIsCurrency0: false } };
  assert.deepEqual([direction(q1, 'buy').zeroForOne, direction(q1, 'sell').zeroForOne], [false, true]);
  assert.equal(direction(coin, 'sell').input, coin.address);
});

test('minOut, parseAmount and formatAmount', () => {
  assert.equal(minOut(10000n, 100), 9900n);
  assert.equal(minOut(10000n, 99999), 5000n); // capped at 50%
  assert.equal(parseAmount('1.5', 18), 1500000000000000000n);
  assert.equal(parseAmount('0', 18), null);
  assert.equal(parseAmount('abc', 18), null);
  assert.equal(parseAmount('0.1234567', 6), null);
  assert.equal(formatAmount(1234567890000000000000n, 18), '1,234.5678');
  assert.equal(formatAmount(500000000000000n, 18), '0.0005');
});

test('refusal turns known errors into plain words', () => {
  assert.match(refusal({ message: 'User rejected the request.' }), /cancelled/);
  assert.match(refusal({ message: 'reverted 0xc47bc67c...a1b44d46...' }), /can’t fill/);
  assert.match(refusal({ shortMessage: 'TooLittleReceived' }), /slippage/);
});
