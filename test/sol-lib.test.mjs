import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUOTES, quoteFor, isPubkey, dbcFeeShares, buildMetadata, parseSide, walletLinks, cleanSymbol } from '../src/sol/sol-lib.mjs';

test('every quote mint is a valid address, and stock mints are Token-2022 with 8 decimals', () => {
  for (const net of Object.keys(QUOTES)) for (const q of QUOTES[net]) assert.ok(isPubkey(q.mint), q.key);
  for (const q of QUOTES.mainnet.filter((x) => x.group === 'stock')) { assert.equal(q.token2022, true); assert.equal(q.decimals, 8); }
  assert.equal(quoteFor('mainnet', 'TSLAx').mint, 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB');
  assert.equal(quoteFor('devnet', 'TSLAx'), null);
});

test('fee split maps to Meteora partner and creator shares', () => {
  assert.deepEqual(dbcFeeShares(), { creatorPct: 60, partnerPct: 40 });
  assert.throws(() => dbcFeeShares({ janus: 500, creator: 6500, holders: 3000 }), /below/);
  assert.throws(() => dbcFeeShares({ janus: 1000, creator: 6000, holders: 2000 }), /10,000/);
});

test('metadata carries the side, and the side reads back', () => {
  const m = buildMetadata({ name: 'Shortcat', symbol: '$scat', image: 'https://x/i.png', side: 'bear', socials: { twitter: 'https://x.com/a', website: '' } });
  assert.equal(m.symbol, 'SCAT');
  assert.equal(m.twitter, 'https://x.com/a');
  assert.equal('website' in m, false);
  assert.match(m.description, /Side: Bear · launched on Janus$/);
  assert.equal(parseSide(m), 'bear');
  assert.equal(parseSide({ description: 'gm\n\nSide: Bull · launched on Janus' }), 'bull');
  assert.equal(parseSide({ description: 'Side: Bull' }), null);
  assert.throws(() => buildMetadata({ name: 'a', symbol: 'A', image: 'x', side: 'up' }), /side/);
  assert.throws(() => buildMetadata({ name: 'a', symbol: 'A B', image: 'x', side: 'bull' }), /Symbol/);
  assert.equal(cleanSymbol(' $pepe '), 'PEPE');
});

test('mobile wallet links open the page inside each wallet', () => {
  const l = walletLinks('https://janus.example/launch?side=bull');
  assert.deepEqual(l.map((x) => x.name), ['Phantom', 'Solflare', 'Backpack']);
  assert.equal(l[0].href, 'https://phantom.app/ul/browse/https%3A%2F%2Fjanus.example%2Flaunch%3Fside%3Dbull?ref=https%3A%2F%2Fjanus.example');
});
