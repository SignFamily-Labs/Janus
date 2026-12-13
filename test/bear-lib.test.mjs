// Bear Side Treasuries: the books (fund, take, buyback, burn, stops), units, the gain plan and the 1x short plan;
// and the Jupiter Perps encoding the bot sends (checked against mainnet in simulation, 2026-12-13).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey } from '@solana/web3.js';
import { readBear, planBear, planShort, unitsFor, navOf, stopPriceFor, USDC, BEAR_RULES } from '../src/sol/bear-lib.mjs';
import { increaseShort, decreaseShort, stopShort, shortPositionPda, shortValue, decodeRequest, PERPS } from '../src/sol/jup-perps.mjs';
import { bearCoinsOf } from '../src/sol/bear-bot.mjs';

let n = 0;
function tx({ t, bal = {}, memo, logs = [], tok = [], ixs = [], keys = [] }) {
  const ks = [...new Set([...Object.keys(bal), ...keys])];
  const tb = (w) => tok.map((x) => ({ mint: x.mint, owner: x.owner, uiTokenAmount: { amount: String(x[w]) } }));
  return { blockTime: t, transaction: { signatures: ['b' + ++n], message: { accountKeys: ks.map((pubkey) => ({ pubkey })), instructions: [...(memo ? [{ program: 'spl-memo', parsed: memo }] : []), ...ixs] } },
    meta: { err: null, logMessages: logs, preBalances: ks.map((x) => bal[x]?.[0] ?? 1), postBalances: ks.map((x) => bal[x]?.[1] ?? 1), preTokenBalances: tb('pre'), postTokenBalances: tb('post') } };
}
const PAY = ['Program log: Instruction: DistributeCreatorFees'];
const usdc = (pre, post) => ({ mint: USDC, owner: 'TW', pre, post });

test('bear books: SOL and stock fees in, funded into units, a gain taken, bought back, burned; a stop noted', () => {
  const coins = { SC: { pair: 'So11111111111111111111111111111111111111112', sol: true }, NC: { pair: 'NVDA', sol: false } };
  const txs = [
    tx({ t: 1, logs: PAY, bal: { TW: [10, 2_000_000_010] }, keys: ['SC'] }), // 2 SOL
    tx({ t: 2, logs: PAY, keys: ['NC'], tok: [{ mint: 'NVDA', owner: 'TW', pre: 0, post: 500 }] }),
    tx({ t: 3, memo: 'janus:bear-fund SC 1500000000 300000000', tok: [usdc(0, 300_000_000)] }), // 1.5 SOL → $300
    tx({ t: 4, memo: 'janus:bear-fund NC 500 100000000', tok: [usdc(0, 100_000_000), { mint: 'NVDA', owner: 'TW', pre: 500, post: 0 }] }),
    tx({ t: 5, memo: 'janus:bear-take SC 30000000', tok: [usdc(40_000_000, 0)] }),
    tx({ t: 6, memo: 'janus:bear-buyback SC', tok: [{ mint: 'SC', owner: 'TW', pre: 0, post: 777 }] }),
    tx({ t: 7, memo: 'janus:bear-burn SC', ixs: [{ parsed: { type: 'burnChecked', info: { mint: 'SC', authority: 'TW', tokenAmount: { amount: '777' } } } }] }),
    tx({ t: 8, logs: ['Program log: Instruction: DecreasePositionWithTpsl'], keys: ['TW'], tok: [usdc(0, 250_000_000)] }),
    tx({ t: 9, memo: 'janus:bear-fund XX 1 1', tok: [usdc(0, 5)] }), // not a Bear treasury coin
  ];
  const b = readBear(txs, { treasury: 'TW', coins });
  assert.equal(b.coins.SC.in, 2_000_000_000n); assert.equal(b.coins.SC.funded, 1_500_000_000n); assert.equal(b.coins.SC.unfunded, 500_000_000n);
  assert.equal(b.coins.SC.costMicroUsd, 300_000_000n);
  assert.equal(b.coins.SC.units, 270_000_000n); assert.equal(b.coins.SC.takenMicroUsd, 40_000_000n);
  assert.equal(b.coins.SC.bought, 777n); assert.equal(b.coins.SC.burned, 777n);
  assert.equal(b.coins.NC.in, 500n); assert.equal(b.coins.NC.unfunded, 0n); assert.equal(b.coins.NC.costMicroUsd, 100_000_000n);
  assert.equal(b.units, 370_000_000n);
  assert.equal(b.stops.length, 1); assert.equal(b.stops[0].usd, 250_000_000n);
  assert.equal(b.coins.XX, undefined);
});

test('units: the first coin gets its micro-USD, later ones their share at today’s worth', () => {
  assert.equal(unitsFor(100_000_000n, { units: 0n, nav: 0n }), 100_000_000n);
  // the treasury doubled: $100 now buys half as many units
  assert.equal(unitsFor(100_000_000n, { units: 100_000_000n, nav: 200_000_000n }), 50_000_000n);
  assert.equal(navOf({ idle: 5n, pending: 7n, short: 11n }), 23n);
});

test('bear plan: take only a 10%+ gain worth $5 or more, less 1%; the cost stays', () => {
  const pool = (nav) => ({ units: 1_000_000_000n, nav });
  const coin = { units: 500_000_000n, costMicroUsd: 500_000_000n }; // half the treasury, cost $500
  assert.equal(planBear(coin, pool(1_080_000_000n)).take, 0n); // +8%
  const p = planBear(coin, pool(1_200_000_000n)); // worth $600: +$100
  assert.equal(p.gain, 100_000_000n); assert.equal(p.take, 99_000_000n);
  assert.equal(p.takeUnits, 82_500_000n); // $99 of $1,200 across 1,000 units
  assert.equal(planBear({ units: 20_000_000n, costMicroUsd: 20_000_000n }, pool(1_200_000_000n)).take, 0n); // $4 gain: under $5
  assert.match(planBear({ units: 0n, costMicroUsd: 0n }, pool(1n)).why, /Nothing/);
});

test('short plan: grow toward 1x with idle USDC, never past the treasury’s worth; $10 to open', () => {
  assert.equal(planShort({ value: 9_000_000n, size: 0n, idle: 9_000_000n, open: false }), null);
  assert.deepEqual(planShort({ value: 50_000_000n, size: 0n, idle: 50_000_000n, open: false }), { sizeDelta: 50_000_000n, collateral: 50_000_000n });
  // SOL fell: the treasury is worth more than the short, so all new USDC goes in at 1x (never more size than USDC)
  assert.deepEqual(planShort({ value: 300_000_000n, size: 200_000_000n, idle: 20_000_000n, open: true }), { sizeDelta: 20_000_000n, collateral: 20_000_000n });
  // SOL rose: size is above worth, so new USDC goes in as collateral with only what reaches 1x
  assert.deepEqual(planShort({ value: 230_000_000n, size: 225_000_000n, idle: 20_000_000n, open: true }), { sizeDelta: 5_000_000n, collateral: 20_000_000n });
  assert.equal(planShort({ value: 230_000_000n, size: 240_000_000n, idle: 20_000_000n, open: true }), null);
  assert.equal(stopPriceFor(100_000_000n), 140_000_000n);
  assert.equal(BEAR_RULES.stopPct, 40);
});

test('only Bear coins with a treasury run here; Bull treasuries keep the stock', () => {
  const coins = [{ mint: 'a', treasury: true, side: 'bear' }, { mint: 'b', treasury: true, side: 'bull' }, { mint: 'c', treasury: false, side: 'bear' }, { mint: 'd', treasury: true, side: null }];
  assert.deepEqual(bearCoinsOf(coins).map((c) => c.mint), ['a']);
});

test('Jupiter Perps: request encoding, position address, and what closing pays back', () => {
  const owner = Keypair.generate().publicKey;
  const inc = increaseShort({ owner, sizeUsd: 20_000_000n, collateral: 20_000_000n, minPrice: 57_000_000n, counter: 7n });
  assert.ok(inc.programId.equals(PERPS)); assert.equal(inc.keys.length, 16); assert.ok(inc.keys[0].isSigner);
  assert.ok(inc.keys[4].pubkey.equals(shortPositionPda(owner)));
  assert.equal(inc.data.length, 8 + 8 + 8 + 1 + 8 + 1 + 8); assert.equal(inc.data[24], 2); // Short
  const dec = decreaseShort({ owner, sizeUsd: 1n, maxPrice: 60_000_000n, counter: 8n });
  assert.equal(dec.data.length, 8 + 8 + 8 + 8 + 1 + 1 + 8);
  const stop = stopShort({ owner, stopPrice: 80_000_000n, oracles: { doves: owner, pythnet: owner }, counter: 9n });
  assert.equal(stop.keys.length, 18);
  // A live short read on 2026-12-13: $128,838.54 short from $62.83, SOL $58.19; Jupiter's API: borrow fee $29.70,
  // close fee $77.30, profit before fees $9,519.58 on $15,387.69 collateral.
  const pos = { sizeUsd: 128_838_540_354n, collateralUsd: 15_387_692_953n, price: 62_831_350n, snapshot: 0n };
  const v = shortValue(pos, { solPrice: 58_190_000n, usdcRate: 230_499n });
  assert.ok(Math.abs(Number(v.borrow) / 1e6 - 29.70) < 0.01);
  assert.ok(Math.abs(Number(v.pnl) / 1e6 - 9519.58) < 5); // mark price rounded to the cent
  assert.equal(shortValue(null, { solPrice: 1n, usdcRate: 0n }).value, 0n);
});

test('a stop request decodes as a standing, whole-position stop with its price', () => {
  const d = Buffer.alloc(260);
  d[200] = 2; d[201] = 1; d[202] = 2; let o = 203;
  d[o++] = 0; d[o++] = 0; d[o++] = 0; // priceSlippage, jupiterMinimumOut, preSwapAmount: none
  d[o++] = 1; d.writeBigUInt64LE(81_000_000n, o); o += 8; // triggerPrice
  d[o++] = 1; d[o++] = 1; // triggerAboveThreshold: true
  d[o++] = 1; d[o++] = 1; // entirePosition: true
  d[o] = 0; // executed
  const r = decodeRequest(d);
  assert.equal(r.stop, true); assert.equal(r.entire, true); assert.equal(r.triggerPrice, 81_000_000n); assert.equal(r.executed, false);
});
