import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTrade, mergeTrades } from '../src/sol/trades-lib.mjs';

const MINT = 'Mint1111', CURVE = 'Curve111', ME = 'Trader11';
const bal = (amount, owner = ME, accountIndex = 3, mint = MINT) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: String(amount) } });
const tx = ({ pre, post, curvePre, curvePost, logs = [], err = null, keys = [ME, 'x', CURVE] }) => ({
  blockTime: 100, transaction: { signatures: ['sig1'], message: { accountKeys: keys.map((k) => ({ pubkey: { toBase58: () => k } })) } },
  meta: { err, preTokenBalances: pre, postTokenBalances: post, preBalances: [5, 0, curvePre], postBalances: [4, 0, curvePost], logMessages: logs },
});

test('a buy: coin up for the signer, SOL into the curve', () => {
  const t = parseTrade(tx({ pre: [], post: [bal(1_000_000)], curvePre: 100, curvePost: 600 }), { mint: MINT, curve: CURVE });
  assert.deepEqual({ side: t.side, tokens: t.tokens, sol: t.sol, launch: t.launch, time: t.time }, { side: 'buy', tokens: 1_000_000n, sol: 500n, launch: false, time: 100_000 });
});

test('a sell: coin down, SOL out of the curve; the launch buy is marked', () => {
  const s = parseTrade(tx({ pre: [bal(900)], post: [bal(400)], curvePre: 600, curvePost: 350 }), { mint: MINT, curve: CURVE });
  assert.equal(s.side, 'sell'); assert.equal(s.tokens, 500n); assert.equal(s.sol, 250n);
  const l = parseTrade(tx({ pre: [], post: [bal(10)], curvePre: 0, curvePost: 30, logs: ['Program log: Instruction: CreateV2'] }), { mint: MINT, curve: CURVE });
  assert.equal(l.launch, true);
});

test('not trades: failed, no coin moved, or only someone else’s balance moved', () => {
  assert.equal(parseTrade(tx({ pre: [], post: [bal(5)], curvePre: 0, curvePost: 1, err: { x: 1 } }), { mint: MINT, curve: CURVE }), null);
  assert.equal(parseTrade(tx({ pre: [bal(5)], post: [bal(5)], curvePre: 0, curvePost: 1 }), { mint: MINT, curve: CURVE }), null);
  assert.equal(parseTrade(tx({ pre: [], post: [bal(5, 'Someone')], curvePre: 0, curvePost: 1 }), { mint: MINT, curve: CURVE }), null);
});

test('after graduation SOL comes from the pool’s wrapped-SOL account', () => {
  const POOLSOL = 'PoolSol1';
  const t = tx({ pre: [bal(0), bal(1000, 'Pool', 4, 'WSOL')], post: [bal(70), bal(1300, 'Pool', 4, 'WSOL')], curvePre: 0, curvePost: 0, keys: [ME, 'x', 'y', 'ata', POOLSOL] });
  const p = parseTrade(t, { mint: MINT, curve: CURVE, poolSolVault: POOLSOL });
  assert.equal(p.side, 'buy'); assert.equal(p.sol, 300n);
});

test('merging pages: newest first, no repeats', () => {
  const m = mergeTrades([{ sig: 'a', time: 1 }, { sig: 'b', time: 3 }], [{ sig: 'b', time: 3 }, null, { sig: 'c', time: 2 }]);
  assert.deepEqual(m.map((t) => t.sig), ['b', 'c', 'a']);
});

test('the program’s trade record wins: SOL paid including fees', () => {
  const events = () => [{ mint: MINT, user: ME, sol: 1000n }, { mint: 'Other', user: ME, sol: 5n }];
  const t = parseTrade(tx({ pre: [], post: [bal(10)], curvePre: 100, curvePost: 600 }), { mint: MINT, curve: CURVE, events });
  assert.equal(t.sol, 1000n);
});
