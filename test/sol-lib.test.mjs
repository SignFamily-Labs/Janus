import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPubkey, janusShares, janusCreator, SHARE_OFFSET, buildMetadata, parseSide, walletLinks, cleanSymbol } from '../src/sol/sol-lib.mjs';

const J = '6CJUynQY2AEJ9WsqJKETXNb2pdQcDW1rHSdyBoQ5jqQL', B = '7UxHbttyfpkqCrwxwFjrV2eyUmt9Nnoy1H8kBKMUaPE5', C = '2EZpuu4fL1hVbRRVT2bbPusdYPzwb8CDTqJ7M2ZiUgQh';

test('the split is Janus first at 10%, burn 30%, creator 60%, adding to 100%', () => {
  const s = janusShares({ janus: J, burn: B, creator: C });
  assert.deepEqual(s.map((x) => [x.address, x.shareBps]), [[J, 1000], [B, 3000], [C, 6000]]);
  assert.equal(s.reduce((n, x) => n + x.shareBps, 0), 10000);
  assert.throws(() => janusShares({ janus: J, burn: B, creator: J }), /Creator/);
  assert.throws(() => janusShares({ janus: J, burn: 'nope', creator: C }), /addresses/);
  assert.equal(SHARE_OFFSET, 8 + 3 + 32 + 32 + 1 + 4);
  assert.ok(isPubkey(J));
});

test('only an exact, locked Janus split counts as a Janus coin', () => {
  const ok = { adminRevoked: true, shareholders: janusShares({ janus: J, burn: B, creator: C }) };
  assert.equal(janusCreator(ok, { janus: J, burn: B }), C);
  assert.equal(janusCreator({ ...ok, adminRevoked: false }, { janus: J, burn: B }), null);
  const cheap = { adminRevoked: true, shareholders: [{ address: J, shareBps: 100 }, { address: B, shareBps: 3000 }, { address: C, shareBps: 6900 }] };
  assert.equal(janusCreator(cheap, { janus: J, burn: B }), null);
  const noBurn = { adminRevoked: true, shareholders: [{ address: J, shareBps: 1000 }, { address: C, shareBps: 3000 }, { address: C, shareBps: 6000 }] };
  assert.equal(janusCreator(noBurn, { janus: J, burn: B }), null);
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
