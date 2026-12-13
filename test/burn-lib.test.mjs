import test from 'node:test';
import assert from 'node:assert/strict';
import { readLedger, planBuyback, splitRewards, RULES } from '../src/sol/burn-lib.mjs';

const BURN = 'Burn1111', REW = 'Rew11111', POT = 'Pot11111', TRE = 'Tre11111', M = 'MintA111', J = 'Janus111';
let n = 0;
// A parsed transaction: balances by address, logs, memos, token balances, parsed inner instructions.
function tx({ t, bal = {}, logs = [], memo, tokens, ixs = [] }) {
  const keys = Object.keys(bal);
  return { blockTime: t, transaction: { signatures: ['s' + ++n], message: { accountKeys: keys.map((k) => ({ pubkey: k })), instructions: [...(memo ? [{ program: 'spl-memo', parsed: memo }] : []), ...ixs] } },
    meta: { err: null, logMessages: logs, preBalances: keys.map((k) => bal[k][0]), postBalances: keys.map((k) => bal[k][1]),
      preTokenBalances: tokens ? [{ mint: tokens.mint, owner: BURN, uiTokenAmount: { amount: String(tokens.pre) } }] : [],
      postTokenBalances: tokens ? [{ mint: tokens.mint, owner: BURN, uiTokenAmount: { amount: String(tokens.post) } }] : [] } };
}
const W = { burn: BURN, rewards: REW, pot: POT, treasury: TRE };

test('fees in, buyback and burn out, per coin', () => {
  const txs = [
    tx({ t: 1, logs: ['Program log: Instruction: DistributeCreatorFees'], bal: { [BURN]: [0, 30_000_000], [M]: [5, 5] } }),
    tx({ t: 2, memo: 'janus:buyback ' + M, bal: { [BURN]: [30_000_000, 7_950_000] }, tokens: { mint: M, pre: 0, post: 1000 } }),
    tx({ t: 3, memo: 'janus:burn ' + M, bal: { [BURN]: [7_950_000, 9_980_000] }, ixs: [{ parsed: { type: 'burnChecked', info: { mint: M, tokenAmount: { amount: '1000' } } } }] }),
  ];
  const { coins } = readLedger(txs, { mints: [M], wallets: W });
  const c = coins[M];
  assert.equal(c.in, 30_000_000n); assert.equal(c.bought, 1000n); assert.equal(c.burned, 1000n);
  assert.equal(c.spent, 22_050_000n - 2_030_000n); // the burn's closed account gives its rent back
  assert.equal(c.available, c.in - c.spent);
  assert.deepEqual(c.events.map((e) => e.kind), ['burn', 'buyback', 'in']);
});

test('$JANUS: payout to the rewards wallet, then the split sends its buyback share', () => {
  const txs = [
    tx({ t: 1, logs: ['Instruction: DistributeCreatorFees'], bal: { [BURN]: [0, 30n], [REW]: [0, 60_000_000], [J]: [1, 1] } }),
    tx({ t: 2, memo: 'janus:split', bal: { [REW]: [60_000_000, 0], [BURN]: [30, 10_000_030], [POT]: [0, 35_000_000], [TRE]: [0, 15_000_000] } }),
  ];
  const { coins, rewards } = readLedger(txs, { mints: [J], wallets: W, janusMint: J });
  assert.equal(rewards.in, 60_000_000n);
  assert.deepEqual(rewards.split.map((x) => [x.buyback, x.pot, x.treasury]), [[10_000_000n, 35_000_000n, 15_000_000n]]);
  assert.equal(coins[J].in, 30n + 10_000_000n);
});

test('ignores failed, repeated, untagged and other coins', () => {
  const ok = tx({ t: 1, logs: ['Instruction: DistributeCreatorFees'], bal: { [BURN]: [0, 100], [M]: [0, 0] } });
  const failed = tx({ t: 2, logs: ['Instruction: DistributeCreatorFees'], bal: { [BURN]: [0, 999], [M]: [0, 0] } }); failed.meta.err = { x: 1 };
  const other = tx({ t: 3, memo: 'janus:buyback NotOurs', bal: { [BURN]: [100, 0] } });
  const plain = tx({ t: 4, bal: { [BURN]: [100, 50] } });
  const { coins } = readLedger([ok, ok, failed, other, plain], { mints: [M], wallets: W });
  assert.equal(coins[M].in, 100n); assert.equal(coins[M].spent, 0n); assert.equal(Object.keys(coins).length, 1);
});

test('split of the rewards: 40 / 35 / 25 of all $JANUS fees, nothing lost to rounding', () => {
  const s = splitRewards(100_000_001n);
  assert.equal(s.buyback, 40_000_000n); assert.equal(s.pot, 35_000_000n); assert.equal(s.treasury, 25_000_001n);
});

test('$JANUS route: locked, one shareholder, the rewards wallet at 100%', async () => {
  const { janusTokenRoute } = await import('../src/sol/janus-token.mjs');
  const cfg = { rewards: 'R' }, sh = (a, bps) => ({ address: { toBase58: () => a }, shareBps: bps });
  assert.equal(janusTokenRoute({ adminRevoked: true, shareholders: [sh('R', 10000)] }, cfg), true);
  assert.equal(janusTokenRoute({ adminRevoked: false, shareholders: [sh('R', 10000)] }, cfg), false); // still changeable
  assert.equal(janusTokenRoute({ adminRevoked: true, shareholders: [sh('R', 9000), sh('X', 1000)] }, cfg), false);
  assert.equal(janusTokenRoute({ adminRevoked: true, shareholders: [sh('X', 10000)] }, cfg), false);
  assert.equal(janusTokenRoute(null, cfg), false);
});

test('plan: waits 24 h, rolls over small amounts, splits big ones', () => {
  const day = 24 * 3600e3, now = 10 * day;
  assert.equal(planBuyback({ firstTradeAt: now - day / 2, available: 10n ** 9n, now }).ok, false);
  assert.match(planBuyback({ firstTradeAt: now - 3 * day, available: 9_999_999n, now }).why, /rolls over/);
  assert.deepEqual(planBuyback({ firstTradeAt: now - 3 * day, available: 20_000_000n, now }).buys, [20_000_000n]);
  const big = planBuyback({ firstTradeAt: now - 3 * day, available: 1_000_000_001n, now });
  assert.equal(big.buys.length, RULES.chunks); assert.equal(big.buys.reduce((a, b) => a + b, 0n), 1_000_000_001n);
});

test('run hour: one fixed hour per day and secret, spread over the day', async () => {
  const { runHour } = await import('../src/sol/server.mjs');
  assert.equal(runHour('2026-12-12', 'a'), runHour('2026-12-12', 'a'));
  const hours = new Set(Array.from({ length: 60 }, (_, i) => runHour(`2027-01-${i}`, 'secret')));
  assert.ok(hours.size > 12);
  for (const x of hours) assert.ok(x >= 0 && x < 24);
});

test('burn run refuses without the secret, and waits for its hour', async () => {
  const { burnRun, runHour } = await import('../src/sol/server.mjs');
  assert.equal((await burnRun({ auth: 'Bearer x', env: { CRON_SECRET: 'y', BURN_KEY: '[1]' } })).status, 401);
  assert.equal((await burnRun({ auth: '', env: {} })).status, 401);
  assert.equal((await burnRun({ auth: 'Bearer y', env: { CRON_SECRET: 'y' } })).body.reason, 'NO_BURN_KEY');
  const h = runHour('2026-12-12', 'y'), at = (k) => Date.UTC(2026, 11, 12) + ((h + k) % 24) * 36e5;
  // three hours after the secret hour: nothing runs
  assert.equal((await burnRun({ auth: 'Bearer y', env: { CRON_SECRET: 'y', BURN_KEY: '[1]' }, now: at(3) })).body.ran, false);
  // two hours after: stage three (Bear Side Treasuries), which does nothing without the treasury key
  const three = (await burnRun({ auth: 'Bearer y', env: { CRON_SECRET: 'y', BURN_KEY: '[1]' }, now: at(2) })).body;
  assert.equal(three.stage, 3); assert.equal(three.bear, null);
  // the hour after: stage two (holder rewards, Side Treasuries), which does nothing without their keys
  const two = (await burnRun({ auth: 'Bearer y', env: { CRON_SECRET: 'y', BURN_KEY: '[1]' }, now: at(1) })).body;
  assert.equal(two.stage, 2); assert.equal(two.holders, null); assert.equal(two.treasury, null);
});

test('mainnet settings: same keys as devnet, valid addresses, no devnet leftovers; the site runs one of them', async () => {
  const fs = await import('node:fs');
  const { PublicKey } = await import('@solana/web3.js');
  const dev = JSON.parse(fs.readFileSync(new URL('../site/sol.devnet.json', import.meta.url)));
  const main = JSON.parse(fs.readFileSync(new URL('../site/sol.mainnet.json', import.meta.url)));
  assert.deepEqual(Object.keys(main).sort(), Object.keys(dev).sort());
  assert.equal(main.net, 'mainnet');
  for (const k of ['janus', 'burn', 'treasury', 'rewards', 'pot']) { new PublicKey(main[k]); assert.notEqual(main[k], dev[k], k + ' is still the devnet wallet'); }
  assert.equal(main.treasury, main.janus); // Janus's 10% lands in the treasury
  assert.equal(new Set([main.janus, main.burn, main.rewards, main.pot, main.holders, main.sideTreasury]).size, 6); // each bot wallet is its own
  for (const k of ['holders', 'sideTreasury']) if (main[k]) new PublicKey(main[k]);
  const live = JSON.parse(fs.readFileSync(new URL('../site/sol.json', import.meta.url)));
  assert.ok([JSON.stringify(main), JSON.stringify(dev)].includes(JSON.stringify(live)), 'site/sol.json must be a copy of sol.mainnet.json or sol.devnet.json');
});

test('bot keys: Phantom text or key-file list; status says yes/no only', async () => {
  const { Keypair } = await import('@solana/web3.js');
  const bs58 = (await import('bs58')).default;
  const { keyFrom, botStatus } = await import('../src/sol/server.mjs');
  const { SOL_CONFIG } = await import('../src/sol/sol-config.mjs');
  const k = Keypair.generate();
  assert.equal(keyFrom(bs58.encode(k.secretKey)).publicKey.toBase58(), k.publicKey.toBase58());
  assert.equal(keyFrom(JSON.stringify([...k.secretKey])).publicKey.toBase58(), k.publicKey.toBase58());
  assert.equal(keyFrom(''), null);
  assert.throws(() => keyFrom('not a key'), /not readable/);
  const st = botStatus({ CRON_SECRET: 's', BURN_KEY: bs58.encode(k.secretKey) });
  assert.deepEqual(st, { secret: true, burnKey: 'other-wallet', rewardsKey: 'missing', potKey: 'missing', holdersKey: 'missing', treasuryKey: 'missing', ready: false }); // a key, but not the burn wallet's
  assert.equal(keyFrom('"' + bs58.encode(k.secretKey) + '"').publicKey.toBase58(), k.publicKey.toBase58());
  assert.equal(botStatus({ BURN_KEY: 'word '.repeat(12) }).burnKey, 'phrase');
  assert.equal(botStatus({ BURN_KEY: 'zzzz' }).burnKey, 'unreadable');
  assert.ok(!JSON.stringify(st).includes(bs58.encode(k.secretKey).slice(0, 8)));
  assert.equal(botStatus({}).ready, false);
  assert.ok(SOL_CONFIG.burn);
});

test('$JANUS and every other coin: buybacks start after 24 h', () => {
  const h = 3600e3, now = 100 * h;
  assert.equal(planBuyback({ firstTradeAt: now - 25 * h, available: 10n ** 9n, now, janus: true }).ok, true);
  assert.match(planBuyback({ firstTradeAt: now - 23 * h, available: 10n ** 9n, now, janus: true }).why, /24 hours/);
  assert.equal(planBuyback({ firstTradeAt: now - 25 * h, available: 10n ** 9n, now }).ok, true);
  assert.match(planBuyback({ firstTradeAt: now - 23 * h, available: 10n ** 9n, now }).why, /24 hours/);
});

test('team burns of $JANUS are counted apart; others’ burns and other coins are not', () => {
  const TEAM = 'Team1111';
  const burn = (mint, authority, amount) => ({ parsed: { type: 'burnChecked', info: { mint, authority, tokenAmount: { amount: String(amount) } } } });
  const txs = [
    tx({ t: 1, bal: { [TEAM]: [100, 95] }, ixs: [burn(J, TEAM, 5_000_000)] }),
    tx({ t: 2, bal: { [TEAM]: [95, 90] }, ixs: [burn(J, TEAM, 5_000_000)] }),
    tx({ t: 3, bal: { Other111: [9, 8] }, ixs: [burn(J, 'Other111', 7)] }),
    tx({ t: 4, bal: { [TEAM]: [90, 85] }, ixs: [burn(M, TEAM, 9)] }),
  ];
  const { coins } = readLedger(txs, { mints: [J, M], wallets: { ...W, team: TEAM }, janusMint: J });
  assert.equal(coins[J].teamBurned, 10_000_000n);
  assert.equal(coins[J].burned, 0n); assert.equal(coins[J].spent, 0n);
  assert.deepEqual(coins[J].events.map((e) => e.kind), ['team-burn', 'team-burn']);
  assert.equal(coins[M], undefined);
});
