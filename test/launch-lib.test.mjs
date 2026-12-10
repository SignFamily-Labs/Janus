import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeFunctionData } from 'viem';
import { readFileSync } from 'node:fs';
import { buildSplit, pickRow, tiersFor, builderSuffix, buildParams, valueFor, HOLDERS, DEFAULT_SPLIT } from '../src/launch-lib.mjs';

const T = '0x1111111111111111111111111111111111111111';
const C = '0x2222222222222222222222222222222222222222';
const abi = JSON.parse(readFileSync(new URL('../abi/LaunchFactory.json', import.meta.url)));

test('builderSuffix matches Montra docs example', () => {
  assert.equal(builderSuffix('my-terminal'), '0x6d792d7465726d696e616c' + '0b' + '00' + '80218021802180218021802180218021');
  assert.throws(() => builderSuffix('Bad Code'));
  assert.throws(() => builderSuffix('ab'));
});

test('default split is Janus 10, creator 60, holders 30 and uses the holders sentinel', () => {
  const s = buildSplit({ treasury: T, creator: C });
  assert.deepEqual(s.feeRecipients, [T, C, HOLDERS]);
  assert.deepEqual(s.feeShares, [1000, 6000, 3000]);
});

test('split rejects bad sums, same wallet, missing treasury, and a Janus slot below the default', () => {
  assert.throws(() => buildSplit({ treasury: T, creator: C, split: { janus: 1000, creator: 6000, holders: 2000 } }), /10,000/);
  assert.throws(() => buildSplit({ treasury: C, creator: C }), /cannot be/);
  assert.throws(() => buildSplit({ treasury: null, creator: C }), /treasury/);
  assert.throws(() => buildSplit({ treasury: T, creator: C, split: { janus: 500, creator: 6500, holders: 3000 } }), /below/);
});

const rows = [
  { id: 0, enabled: true, quote: '0x0000000000000000000000000000000000000000', totalFeePips: 10000, earlyBuyFeeWindow: 0 },
  { id: 1, enabled: true, quote: '0x0000000000000000000000000000000000000000', totalFeePips: 20000, earlyBuyFeeWindow: 0 },
  { id: 2, enabled: true, quote: '0x0000000000000000000000000000000000000000', totalFeePips: 20000, earlyBuyFeeWindow: 300 },
  { id: 3, enabled: false, quote: '0x0000000000000000000000000000000000000000', totalFeePips: 30000, earlyBuyFeeWindow: 0 },
  { id: 4, enabled: true, quote: '0x9039ebd84ee2a0e198eb265e692390762995872c', totalFeePips: 20000, earlyBuyFeeWindow: 0 },
];

test('pickRow matches quote, tier and window, skips disabled rows', () => {
  assert.equal(pickRow(rows, { quote: '0x0000000000000000000000000000000000000000', feePips: 20000 }).id, 1);
  assert.equal(pickRow(rows, { quote: '0x0000000000000000000000000000000000000000', feePips: 20000, antiSnipeSeconds: 300 }).id, 2);
  assert.equal(pickRow(rows, { quote: '0x0000000000000000000000000000000000000000', feePips: 30000 }), null);
  assert.equal(pickRow(rows, { quote: '0x' + '9039ebd84ee2a0e198eb265e692390762995872c'.toUpperCase(), feePips: 20000 }).id, 4);
});

test('tiersFor lists enabled fee tiers and windows', () => {
  assert.deepEqual(tiersFor(rows, '0x0000000000000000000000000000000000000000'), { fees: [10000, 20000], windows: [0, 300] });
});

test('valueFor: native row adds first buy, ERC-20 row is the fee alone', () => {
  assert.equal(valueFor(rows[0], 5n, 100n), 105n);
  assert.equal(valueFor(rows[4], 5n, 100n), 5n);
});

test('buildParams encodes against the real factory ABI', () => {
  const split = buildSplit({ treasury: T, creator: C });
  const p = buildParams({ name: 'Test Bull', symbol: '$TBULL', metadataURI: 'ipfs://m', logo: 'ipfs://i', description: 'x', configId: 1, split, firstBuyAmount: 10n });
  assert.equal(p.symbol, 'TBULL');
  const data = encodeFunctionData({ abi, functionName: 'launch', args: [p] });
  assert.match(data, /^0x[0-9a-f]+$/);
  assert.throws(() => buildParams({ name: '', symbol: 'X', metadataURI: 'a', logo: 'b', configId: 1, split }), /Name/);
  assert.throws(() => buildParams({ name: 'A', symbol: 'X', metadataURI: '', logo: '', configId: 1, split }), /image/);
});

test('default split constants match the approved numbers', () => {
  assert.deepEqual(DEFAULT_SPLIT, { janus: 1000, creator: 6000, holders: 3000 });
});

test('cleanSocials turns handles and bare domains into https links and rejects junk', async () => {
  const { cleanSocial, cleanSocials } = await import('../src/launch-lib.mjs');
  assert.equal(cleanSocial('twitter', '@janus_xyz'), 'https://x.com/janus_xyz');
  assert.equal(cleanSocial('twitter', 'twitter.com/janus'), 'https://twitter.com/janus');
  assert.equal(cleanSocial('telegram', 'janusportal'), 'https://t.me/janusportal');
  assert.equal(cleanSocial('website', 'janus.fun'), 'https://janus.fun');
  assert.equal(cleanSocial('website', 'http://janus.fun/about/'), 'https://janus.fun/about');
  assert.equal(cleanSocial('discord', 'abc123'), 'https://discord.gg/abc123');
  assert.equal(cleanSocial('website', '  '), '');
  assert.throws(() => cleanSocial('website', 'javascript:alert(1)'));
  assert.throws(() => cleanSocial('twitter', 'https://evil.com/x'), /x\.com/);
  assert.throws(() => cleanSocial('website', 'notalink'));
  assert.deepEqual(cleanSocials({ website: 'a.io' }), { twitter: '', telegram: '', discord: '', website: 'https://a.io' });
});
