// Holder rewards and Side Treasuries: the locked split, who gets paid, and both wallets' books.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { janusShares, janusSplit, janusCreator, HOLDER_PCTS, holderBpsOf } from '../src/sol/sol-lib.mjs';
import { readHolders, planHolders, HOLDER_RULES } from '../src/sol/holders-lib.mjs';
import { readTreasury, planTreasury } from '../src/sol/treasury-lib.mjs';

const k = () => Keypair.generate().publicKey.toBase58();
const J = k(), B = k(), C = k(), H = k(), T = k();
const W = { janus: J, burn: B, holders: H, sideTreasury: T };
const locked = (shares) => ({ adminRevoked: true, shareholders: shares });

test('split: holders get 0/10/20/30% of the creator’s 60; the treasury takes the burn’s 30', () => {
  assert.deepEqual(HOLDER_PCTS.map(holderBpsOf), [0, 600, 1200, 1800]);
  const plain = janusShares({ janus: J, burn: B, creator: C });
  assert.deepEqual(plain.map((x) => x.shareBps), [1000, 3000, 6000]);
  const withH = janusShares({ janus: J, burn: B, creator: C, holders: H, holderPct: 20 });
  assert.deepEqual(withH.map((x) => [x.address, x.shareBps]), [[J, 1000], [B, 3000], [C, 4800], [H, 1200]]);
  assert.equal(withH.reduce((s, x) => s + x.shareBps, 0), 10000);
  const tre = janusShares({ janus: J, burn: B, creator: C, treasury: T, holders: H, holderPct: 30 });
  assert.deepEqual(tre.map((x) => [x.address, x.shareBps]), [[J, 1000], [T, 3000], [C, 4200], [H, 1800]]);
  assert.throws(() => janusShares({ janus: J, burn: B, creator: C, holders: H, holderPct: 15 }), /Holder share/);
  assert.throws(() => janusShares({ janus: J, burn: B, creator: C, holderPct: 10 }), /not set up/);
  assert.throws(() => janusShares({ janus: J, burn: B, creator: H, holders: H, holderPct: 10 }), /Creator/);
});

test('recognising Janus coins: every split Janus writes, and nothing else', () => {
  const ok = (sh) => janusSplit(locked(sh), W);
  assert.deepEqual(ok(janusShares({ janus: J, burn: B, creator: C })), { creator: C, creatorBps: 6000, holderBps: 0, treasury: false });
  assert.deepEqual(ok(janusShares({ janus: J, burn: B, creator: C, holders: H, holderPct: 10 })), { creator: C, creatorBps: 5400, holderBps: 600, treasury: false });
  assert.deepEqual(ok(janusShares({ janus: J, burn: B, creator: C, treasury: T })), { creator: C, creatorBps: 6000, holderBps: 0, treasury: true });
  assert.equal(janusCreator(locked(janusShares({ janus: J, burn: B, creator: C })), W), C);
  // not locked; a stranger in the holders slot; a holder share Janus never offers; creator share not matching
  assert.equal(janusSplit({ ...locked(janusShares({ janus: J, burn: B, creator: C })), adminRevoked: false }, W), null);
  const X = k();
  assert.equal(ok([{ address: J, shareBps: 1000 }, { address: B, shareBps: 3000 }, { address: C, shareBps: 5400 }, { address: X, shareBps: 600 }]), null);
  assert.equal(ok([{ address: J, shareBps: 1000 }, { address: B, shareBps: 3000 }, { address: C, shareBps: 5500 }, { address: H, shareBps: 500 }]), null);
  assert.equal(ok([{ address: J, shareBps: 1000 }, { address: B, shareBps: 3000 }, { address: C, shareBps: 6000 }, { address: H, shareBps: 600 }]), null);
  // a treasury split is only recognised where the site has a treasury wallet
  assert.equal(janusSplit(locked(janusShares({ janus: J, burn: B, creator: C, treasury: T })), { janus: J, burn: B }), null);
  // holders without a holders wallet in the settings: not recognised
  assert.equal(janusSplit(locked(janusShares({ janus: J, burn: B, creator: C, holders: H, holderPct: 10 })), { janus: J, burn: B }), null);
});

test('holder payout: pro rata to holdings, Janus wallets and creator left out, small parts wait', () => {
  const balances = [{ owner: 'a', amount: 600n }, { owner: 'b', amount: 300n }, { owner: 'a', amount: 100n }, { owner: 'tiny', amount: 1n }, { owner: 'curve', amount: 10_000n }, { owner: 'creator', amount: 5_000n }];
  const p = planHolders({ available: 100_005_000n, balances, exclude: ['curve', 'creator'] });
  assert.equal(p.held, 1001n);
  // one transaction's fee comes off first: 100,000,000 shared over 1,001 units
  assert.deepEqual(p.pay.map((x) => [x.owner, x.lamports]), [['a', 69_930_069n], ['b', 29_970_029n]]); // 'tiny' would get ~0.0001 SOL: waits
  assert.ok(p.total <= 100_000_000n);
  assert.deepEqual(planHolders({ available: 9_999_999n, balances }).pay, []); // under 0.01 SOL waiting
  assert.deepEqual(planHolders({ available: 1_000_000_000n, balances: [{ owner: 'curve', amount: 5n }], exclude: ['curve'] }).pay, []); // nobody else holds
  // the recipient cap keeps the largest holders
  const many = Array.from({ length: 400 }, (_, i) => ({ owner: 'w' + i, amount: BigInt(1000 + i) }));
  const big = planHolders({ available: 100_000_000_000n, balances: many });
  assert.equal(big.pay.length, HOLDER_RULES.maxRecipients);
  assert.equal(big.pay[0].owner, 'w399');
});

// A minimal parsed transaction.
let n = 0;
function tx({ t, bal = {}, memo, logs = [], tok = [], ixs = [], keys = [] }) {
  const ks = [...new Set([...Object.keys(bal), ...keys])];
  const tb = (w) => tok.map((x) => ({ mint: x.mint, owner: x.owner, uiTokenAmount: { amount: String(x[w]) } }));
  return { blockTime: t, transaction: { signatures: ['r' + ++n], message: { accountKeys: ks.map((pubkey) => ({ pubkey })), instructions: [...(memo ? [{ program: 'spl-memo', parsed: memo }] : []), ...ixs] } },
    meta: { err: null, logMessages: logs, preBalances: ks.map((x) => bal[x]?.[0] ?? 1), postBalances: ks.map((x) => bal[x]?.[1] ?? 1), preTokenBalances: tb('pre'), postTokenBalances: tb('post') } };
}
const PAY = ['Program log: Instruction: DistributeCreatorFees'];

test('holders books: fees in per coin, a stock coin swapped to SOL, payouts out', () => {
  const txs = [
    tx({ t: 1, logs: PAY, bal: { HW: [0, 40_000_000] }, keys: ['COIN'] }),
    tx({ t: 2, logs: PAY, keys: ['NV'], tok: [{ mint: 'NVDA', owner: 'HW', pre: 0, post: 500 }] }),
    tx({ t: 3, memo: 'janus:holders-swap NV', bal: { HW: [40_000_000, 52_000_000] }, tok: [{ mint: 'NVDA', owner: 'HW', pre: 500, post: 100 }] }),
    tx({ t: 4, memo: 'janus:holders COIN', bal: { HW: [52_000_000, 21_990_000], x: [0, 20_000_000], y: [5, 10_000_005] } }),
  ];
  const { coins } = readHolders(txs, { holders: 'HW', mints: ['COIN', 'NV'], stocks: { NV: 'NVDA' } });
  assert.equal(coins.COIN.in, 40_000_000n);
  assert.equal(coins.COIN.paid, 30_010_000n); // includes the network fee
  assert.equal(coins.COIN.recipients, 2);
  assert.equal(coins.COIN.available, 9_990_000n);
  assert.equal(coins.NV.stockIn, 500n); assert.equal(coins.NV.stockSwapped, 400n); assert.equal(coins.NV.stockWaiting, 100n);
  assert.equal(coins.NV.swappedIn, 12_000_000n); assert.equal(coins.NV.available, 12_000_000n);
});

test('treasury books: stock in, booked at a price, gain spent on the coin and burned', () => {
  const stocks = { TC: { mint: 'TSLA', decimals: 8 } };
  const txs = [
    tx({ t: 1, logs: PAY, keys: ['TC'], tok: [{ mint: 'TSLA', owner: 'TW', pre: 0, post: 200_000_000 }] }), // 2 shares
    tx({ t: 2, memo: 'janus:treasury-book TC 200000000 400000000' }), // at $400
    tx({ t: 3, logs: PAY, keys: ['TC'], tok: [{ mint: 'TSLA', owner: 'TW', pre: 200_000_000, post: 300_000_000 }] }), // +1, not booked yet
    tx({ t: 4, memo: 'janus:treasury-buyback TC', tok: [{ mint: 'TSLA', owner: 'TW', pre: 300_000_000, post: 280_000_000 }, { mint: 'TC', owner: 'TW', pre: 0, post: 999 }] }),
    tx({ t: 5, memo: 'janus:treasury-burn TC', ixs: [{ parsed: { type: 'burnChecked', info: { mint: 'TC', authority: 'TW', tokenAmount: { amount: '999' } } } }] }),
  ];
  const c = readTreasury(txs, { treasury: 'TW', mints: ['TC'], stocks }).coins.TC;
  assert.equal(c.in, 300_000_000n); assert.equal(c.booked, 200_000_000n); assert.equal(c.unbooked, 100_000_000n);
  assert.equal(c.costMicroUsd, 800_000_000n); // $800
  assert.equal(c.spent, 20_000_000n); assert.equal(c.held, 280_000_000n);
  assert.equal(c.bought, 999n); assert.equal(c.burned, 999n);
});

test('treasury plan: spend only a 10%+ gain on booked shares, worth 0.05 SOL or more', () => {
  const base = { held: 200_000_000n, booked: 200_000_000n, costMicroUsd: 800_000_000n, decimals: 8, solPerShare: 2 };
  assert.equal(planTreasury({ ...base, usd: 430 }).sell, 0n); // +7.5%
  const p = planTreasury({ ...base, usd: 500 }); // +25%: $200 gain = 0.4 share, less 1%
  assert.equal(p.gainUsd, 200);
  assert.equal(p.sell, 39_600_000n);
  // shares that came in since the last booking never count as gain
  assert.equal(planTreasury({ ...base, held: 300_000_000n, usd: 430 }).sell, 0n);
  // a tiny gain in SOL holds; no price waits
  assert.equal(planTreasury({ ...base, usd: 500, solPerShare: 0.1 }).sell, 0n);
  assert.match(planTreasury({ ...base, usd: undefined }).why, /No live price/);
});
