import test from 'node:test';
import assert from 'node:assert/strict';
import { creatorRoute, holderShare, slotClaimable, splitSteps, worth } from '../src/claim-lib.mjs';

const TREASURY = '0xf6d75d1876835df822a5b43e1116e82806f46e8d', CREATOR = '0x63269c31954244d14a553dadfbdd7c07fce7962e', TOKEN = '0xb79453002902c9cc93a2dca437e5c6b5a76b91a4';
const janusCoin = { address: TOKEN, recipientKind: 'splitter', recipient: '0x1a08e9e119246805158e55de37dadfe762edb80e', splitter: { address: '0x1a08e9e119246805158e55de37dadfe762edb80e', recipients: [TREASURY, CREATOR, TOKEN], shares: [1000, 6000, 3000] } };

test('creatorRoute finds the slot of the creator and of Janus, nothing for others', () => {
  assert.deepEqual(creatorRoute(janusCoin, CREATOR.toUpperCase().replace('0X', '0x')), { kind: 'split', splitter: janusCoin.splitter.address, share: 6000 });
  assert.equal(creatorRoute(janusCoin, TREASURY).share, 1000);
  assert.equal(creatorRoute(janusCoin, '0x000000000000000000000000000000000000beef'), null);
  assert.equal(creatorRoute(janusCoin, null), null);
  assert.deepEqual(creatorRoute({ recipientKind: 'wallet', recipient: CREATOR }, CREATOR), { kind: 'direct', share: 10000 });
});

test('holderShare reads the holders slot of a split, or the whole stream', () => {
  assert.equal(holderShare(janusCoin), 3000);
  assert.equal(holderShare({ recipientKind: 'holders' }), 10000);
  assert.equal(holderShare({ recipientKind: 'wallet' }), 0);
});

test('slotClaimable and splitSteps', () => {
  assert.equal(slotClaimable({ owed: 5n, poolClaimable: 1000n, share: 6000 }), 605n);
  assert.deepEqual(splitSteps({ owed: 0n, poolClaimable: 10n }), ['distribute', 'collect']);
  assert.deepEqual(splitSteps({ owed: 3n, poolClaimable: 0n }), ['collect']);
  assert.deepEqual(splitSteps({ owed: 0n, poolClaimable: 0n }), []);
  assert.equal(worth(10n ** 12n), true);
  assert.equal(worth(10n ** 11n), false);
});
