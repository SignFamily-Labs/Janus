// Stock pairs: the pair list, SOL rates, curve maths in a stock, the scoreboard and the buyback books for a coin paired
// with a stock, and reading transactions of any version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { STOCK_PAIRS, SOL_PAIR, pairOf, pairByKey, ratesFrom, SOL_MINT } from '../src/sol/pairs.mjs';
import { curveStats } from '../src/sol/sol-lib.mjs';
import { tallySides } from '../src/sol/score-lib.mjs';
import { readLedger, planBuyback } from '../src/sol/burn-lib.mjs';
import { chartSeries } from '../src/sol/chart-lib.mjs';
import { parsedTxs } from '../src/sol/txs.mjs';

const NVDA = pairByKey('NVDAx');

test('pair list: 20 stocks on Token-2022 with 8 decimals, SOL on the classic token program', () => {
  assert.equal(STOCK_PAIRS.length, 20);
  for (const p of STOCK_PAIRS) {
    assert.equal(p.program, TOKEN_2022_PROGRAM_ID.toBase58(), p.key);
    assert.equal(p.decimals, 8);
    assert.match(p.mint, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  }
  assert.equal(SOL_PAIR.program, TOKEN_PROGRAM_ID.toBase58());
  assert.equal(new Set(STOCK_PAIRS.map((p) => p.mint)).size, 20);
  assert.equal(NVDA.name, 'NVIDIA');
});

test('pairOf: the zero key and wrapped SOL are SOL; a listed stock is itself; anything else is null', () => {
  assert.equal(pairOf('11111111111111111111111111111111'), SOL_PAIR);
  assert.equal(pairOf(SOL_MINT), SOL_PAIR);
  assert.equal(pairOf(null), SOL_PAIR);
  assert.equal(pairOf(NVDA.mint), NVDA);
  assert.equal(pairOf({ toBase58: () => NVDA.mint }), NVDA);
  assert.equal(pairOf('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), null); // USDC: not a Janus pair
});

test('ratesFrom: SOL per share from USD prices; missing prices left out', () => {
  const r = ratesFrom({ [SOL_MINT]: { usdPrice: 50 }, [NVDA.mint]: { usdPrice: 125 } }, [SOL_MINT, NVDA.mint, pairByKey('TSLAx').mint]);
  assert.equal(r[NVDA.mint], 2.5);
  assert.equal(r[pairByKey('TSLAx').mint], undefined);
  assert.deepEqual(ratesFrom({}, [SOL_MINT, NVDA.mint]), {});
});

test('curveStats in a stock: 8-decimal reserves give prices and goal in shares', () => {
  const global = { initialVirtualSolReserves: '30000000000', initialVirtualTokenReserves: '1073000000000000', initialRealTokenReserves: '793100000000000' };
  const v0 = 2_563_168_089n; // NVDAx's starting reserve, 25.63 shares
  const curve = { virtualQuoteReserves: String(v0), virtualTokenReserves: global.initialVirtualTokenReserves, realTokenReserves: global.initialRealTokenReserves, realQuoteReserves: '0', tokenTotalSupply: '1000000000000000', initialVirtualQuoteReserves: String(v0) };
  const s = curveStats(curve, global, 8);
  assert.ok(Math.abs(s.price - 25.63168089 / 1.073e9) / s.price < 1e-9);
  assert.ok(Math.abs(s.mcap - s.price * 1e9) < 1e-9);
  // goal: what buying the whole curve takes, in shares, from the curve's own starting reserve
  const t0 = 1073e12, r0 = 793.1e12, expect = ((Number(v0) * t0) / (t0 - r0) - Number(v0)) / 1e8;
  assert.ok(Math.abs(s.goal - expect) < 1e-6);
  assert.equal(curveStats(curve, global).goal * 10, s.goal); // same reserve read at 9 decimals is 10× smaller
});

test('scoreboard: a stock coin counts in SOL at its rate, and sits out with no price', () => {
  const coins = [
    { mint: 'S', side: 'bull', mcap: 10, symbol: 'S', name: 'S' }, // SOL coin
    { mint: 'N', side: 'bull', mcap: 4, mcapSol: 10, decimals: 8, rate: 2.5, symbol: 'N', name: 'N' },
    { mint: 'X', side: 'bear', mcap: 4, mcapSol: null, decimals: 8, rate: null, symbol: 'X', name: 'X' },
  ];
  const trades = [
    { mint: 'S', side: 'buy', sol: 1_000_000_000n, trader: 'a' },
    { mint: 'N', side: 'buy', sol: 200_000_000n, trader: 'b' }, // 2 shares = 5 SOL
    { mint: 'X', side: 'buy', sol: 900_000_000n, trader: 'c' },
  ];
  const { sides } = tallySides(coins, trades);
  assert.equal(sides.bull.volume, 6);
  assert.equal(sides.bull.mcap, 20);
  assert.equal(sides.bear.volume, 0);
  assert.equal(sides.bear.mcap, 0);
  assert.equal(sides.bull.top.mint, 'N');
});

test('chartSeries: trade sizes in the pair’s decimals', () => {
  const pts = chartSeries({ trades: [{ sig: 'a', time: 1, price: 2, side: 'buy', sol: 150_000_000n, trader: 't' }], supply: 10, decimals: 8 });
  assert.equal(pts[0].sol, 1.5);
  assert.equal(pts[0].mcap, 20);
});

// A minimal parsed transaction: account keys, SOL and token balances, logs, memos.
const W = { burn: 'BURN', rewards: 'RW', pot: 'POT', treasury: 'TR' };
function tx(sig, t, { keys = [], sol = {}, tok = [], logs = [], memo = null } = {}) {
  const ks = [...new Set(['FEEPAYER', ...keys, ...Object.keys(sol)])];
  const pre = ks.map((k) => 10_000_000_000), post = ks.map((k) => 10_000_000_000 + (sol[k] ?? 0));
  const bal = (when) => tok.map((x, i) => ({ accountIndex: 100 + i, mint: x.mint, owner: x.owner, uiTokenAmount: { amount: String(when === 'pre' ? x.pre : x.post) } }));
  return { blockTime: t, transaction: { signatures: [sig], message: { accountKeys: ks.map((pubkey) => ({ pubkey })), instructions: memo ? [{ program: 'spl-memo', parsed: memo }] : [] } },
    meta: { err: null, preBalances: pre, postBalances: post, preTokenBalances: bal('pre'), postTokenBalances: bal('post'), logMessages: logs, innerInstructions: [] } };
}

test('books: a stock coin’s fees and buybacks are counted in its stock, not SOL', () => {
  const coin = 'COIN', stock = NVDA.mint;
  const txs = [
    // payout: the burn wallet's stock goes up 30 units; its SOL goes down (rent for its stock account): ignored
    tx('pay', 10, { keys: [coin], sol: { BURN: -2_039_280 }, tok: [{ mint: stock, owner: 'BURN', pre: 0, post: 30_000_000 }], logs: ['Program log: Instruction: DistributeCreatorFeesV2'] }),
    // buyback: spends 20 units of stock, gets coins
    tx('buy', 20, { sol: { BURN: -5000 }, tok: [{ mint: stock, owner: 'BURN', pre: 30_000_000, post: 10_000_000 }, { mint: coin, owner: 'BURN', pre: 0, post: 777 }], memo: 'janus:buyback ' + coin }),
  ];
  const { coins } = readLedger(txs, { mints: [coin], wallets: W, stocks: { [coin]: stock } });
  assert.equal(coins[coin].in, 30_000_000n);
  assert.equal(coins[coin].spent, 20_000_000n);
  assert.equal(coins[coin].bought, 777n);
  assert.equal(coins[coin].available, 10_000_000n);
  // the same transactions read as a SOL coin would count the SOL moves instead
  const asSol = readLedger(txs, { mints: [coin], wallets: W }).coins[coin];
  assert.equal(asSol?.in ?? 0n, 0n);
});

test('plan: a stock coin’s minimums follow the stock’s price; no price means wait', () => {
  const base = { firstTradeAt: 1, now: 2 * 864e5 };
  const per = 2.5 / 1e8; // SOL per smallest unit (a share at 2.5 SOL)
  // 0.01 SOL = 0.004 shares = 400,000 units
  assert.equal(planBuyback({ ...base, available: 399_999n, solPerUnit: per }).ok, false);
  const p = planBuyback({ ...base, available: 400_000n, solPerUnit: per });
  assert.equal(p.ok, true); assert.deepEqual(p.buys, [400_000n]);
  // 0.05 SOL a buy = 2,000,000 units: 7,000,000 splits into 3
  assert.equal(planBuyback({ ...base, available: 7_000_000n, solPerUnit: per }).buys.length, 3);
  const none = planBuyback({ ...base, available: 9_000_000n, solPerUnit: null });
  assert.equal(none.ok, false); assert.match(none.why, /No live price/);
  // a SOL coin is unchanged
  assert.equal(planBuyback({ ...base, available: 10_000_000n }).ok, true);
});

test('parsedTxs: one batched request asking for any version; missing ones are null', async () => {
  let sent;
  const fetchFn = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, json: async () => [{ jsonrpc: '2.0', id: 1, result: { slot: 2 } }, { jsonrpc: '2.0', id: 0, result: null }] };
  };
  const out = await parsedTxs({ rpcEndpoint: 'https://rpc.example/' }, ['s0', 's1'], fetchFn);
  assert.deepEqual(out, [null, { slot: 2 }]);
  assert.equal(sent.url, 'https://rpc.example/');
  assert.equal(sent.body.length, 2);
  assert.equal(sent.body[0].params[1].maxSupportedTransactionVersion, 1);
  assert.equal(sent.body[0].params[1].encoding, 'jsonParsed');
  await assert.rejects(parsedTxs({ rpcEndpoint: 'x' }, ['a'], async () => ({ ok: false, status: 429 })), /429/);
  assert.deepEqual(await parsedTxs({ rpcEndpoint: 'x' }, [], fetchFn), []);
});
