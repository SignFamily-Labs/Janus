import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkList, dayReport, amountText } from '../src/sol/check-lib.mjs';
import { readLedger } from '../src/sol/burn-lib.mjs';

const H = 36e5, NOW = Date.UTC(2026, 11, 20, 12);
const bot = { secret: true, burnKey: 'ok', rewardsKey: 'ok', potKey: 'ok', holdersKey: 'ok', treasuryKey: 'ok', ready: true };
const base = (over = {}) => ({
  at: NOW, net: 'mainnet', mint: 'M', bot, rules: { startAfterHours: 24, minSol: 0.01 }, runs: [],
  curve: { complete: false, pair: 'SOL', creatorFeeWaiting: '0' },
  split: { locked: true, janus: true, shares: [{ role: 'janus', bps: 1000 }, { role: 'burn', bps: 3000 }, { role: 'creator', bps: 4800 }, { role: 'holders', bps: 1200 }] },
  coin: { mint: 'M', symbol: 'TEST', name: 'Test', side: 'bull', pair: 'SOL', decimals: 9, launchedAt: NOW - 2 * H, in: '0', waiting: '0', burned: '0', events: [] },
  holders: { holderPct: 12, in: '0', paid: '0', payouts: 0, recipients: 0, waiting: '0', stockWaiting: '0', events: [] },
  treasury: null, ...over,
});
const byId = (l) => Object.fromEntries(l.map((c) => [c.id, c]));

test('check: a fresh coin, set up right, is all done or not yet', () => {
  const c = byId(checkList(base(), NOW));
  for (const k of ['coin', 'split', 'listed', 'side', 'keys']) assert.equal(c[k].state, 'ok', k);
  assert.match(c.split.detail, /Janus 10% · Buyback and burn 30% · Creator 48% · Holders 12%/);
  assert.equal(c.run.state, 'wait');
  assert.equal(c.fees.state, 'wait');
  assert.equal(c.buyback.state, 'wait'); assert.match(c.buyback.title, /Buybacks start 2026-12-21 10:00 UTC/);
  assert.equal(c.holders.state, 'wait');
  assert.equal(c.treasury.state, 'off');
});

test('check: missing, unlocked and foreign splits stop early; a missing key is flagged', () => {
  assert.deepEqual(checkList(base({ curve: null }), NOW).map((c) => c.state), ['bad']);
  const none = checkList(base({ split: null }), NOW);
  assert.equal(none.at(-1).id, 'split'); assert.equal(none.at(-1).state, 'bad');
  assert.equal(checkList(base({ split: { locked: true, janus: false, shares: [] } }), NOW).at(-1).title, 'Fee split is locked, but it is not Janus’s');
  assert.equal(checkList(base({ split: { locked: false, janus: true, shares: [] } }), NOW).at(-1).title, 'Fee split is not locked');
  const k = byId(checkList(base({ bot: { ...bot, holdersKey: 'missing' } }), NOW)).keys;
  assert.equal(k.state, 'bad'); assert.match(k.detail, /holders/);
  // A treasury key is not needed by a coin without a treasury.
  assert.equal(byId(checkList(base({ bot: { ...bot, treasuryKey: 'missing' } }), NOW)).keys.state, 'ok');
});

test('check: activity turns checks done; an old run receipt is flagged', () => {
  const d = base({
    coin: { ...base().coin, launchedAt: NOW - 50 * H, in: '20000000', burned: '5000000000', events: [{ kind: 'buyback', t: NOW - 3 * H, sig: 'b', sol: '10000000', tokens: '5000000000' }] },
    holders: { ...base().holders, in: '8000000', paid: '7000000', payouts: 1, recipients: 9 },
    runs: [{ stage: 2, day: '2026-12-20', t: NOW - 2 * H, sig: 'r2', counts: { holders: 1 } }, { stage: 1, day: '2026-12-20', t: NOW - 3 * H, sig: 'r1', counts: { paid: 1, buys: 1, errors: 0 } }],
  });
  const c = byId(checkList(d, NOW));
  assert.equal(c.run.state, 'ok'); assert.equal(c.fees.state, 'ok'); assert.equal(c.buyback.state, 'ok'); assert.equal(c.holders.state, 'ok');
  assert.match(c.fees.detail, /0\.02 SOL to buyback and burn, 0\.008 SOL for holders/);
  assert.equal(byId(checkList(d, NOW + 30 * H)).run.state, 'bad');
});

test('check: a Side Treasury coin has no buybacks and reports its booked shares', () => {
  const d = base({
    curve: { complete: false, pair: 'NVDAx' },
    coin: { ...base().coin, pair: 'NVDAx', decimals: 8, launchedAt: NOW - 50 * H },
    holders: null,
    split: { locked: true, janus: true, shares: [{ role: 'janus', bps: 1000 }, { role: 'sideTreasury', bps: 3000 }, { role: 'creator', bps: 6000 }] },
    treasury: { in: '300000000', held: '300000000', booked: '200000000', costMicroUsd: '360000000', burned: '0', events: [] },
  });
  const c = byId(checkList(d, NOW));
  assert.equal(c.buyback.state, 'off'); assert.equal(c.holders.state, 'off');
  assert.equal(c.treasury.state, 'ok'); assert.match(c.treasury.detail, /Booked 2 NVDAx at \$180\.00 a share/);
  assert.match(c.fees.detail, /3 NVDAx into its Side Treasury/);
});

test('day report: events by UTC day, newest first, run receipts since launch', () => {
  const d = base({
    coin: { ...base().coin, launchedAt: Date.UTC(2026, 11, 19, 8), events: [{ kind: 'in', t: Date.UTC(2026, 11, 20, 5), sig: 'a', sol: '20000000' }, { kind: 'burn', t: Date.UTC(2026, 11, 20, 5, 1), sig: 'b', sol: '0', tokens: '1000000' }] },
    holders: { ...base().holders, events: [{ kind: 'paid', t: Date.UTC(2026, 11, 19, 23), sig: 'c', sol: '7000000', wallets: 9 }] },
    runs: [{ stage: 1, day: '2026-12-20', t: Date.UTC(2026, 11, 20, 5, 2), sig: 'r', counts: { paid: 1, buys: 0, errors: 0 } }, { stage: 1, day: '2026-12-10', t: Date.UTC(2026, 11, 10), sig: 'old', counts: {} }],
  });
  const r = dayReport(d);
  assert.deepEqual(r.map((x) => x.day), ['2026-12-20', '2026-12-19']);
  assert.deepEqual(r[0].items.map((x) => x.sig), ['r', 'b', 'a']);
  assert.match(r[0].items[0].text, /Daily run: paid 1 \(all coins\)/);
  assert.match(r[1].items[0].text, /Paid holders 0\.007 SOL across 9 wallets/);
  assert.equal(amountText('0', 9, 'SOL'), '0 SOL');
});

test('ledger: run receipts are read and never counted as spending', () => {
  const burn = 'BURN', memo = (text) => ({ program: 'spl-memo', parsed: text });
  const tx = (sig, t, text) => ({ blockTime: t, transaction: { signatures: [sig], message: { accountKeys: [{ pubkey: burn }], instructions: [memo(text)] } }, meta: { err: null, preBalances: [100], postBalances: [95], logMessages: [] } });
  const { runs, coins } = readLedger([tx('a', 10, 'janus:run 2026-12-20 paid=2 buys=1 burns=1 pot=0 errors=0'), tx('b', 20, 'janus:run2 2026-12-20 holders=1 booked=0 buys=0 errors=1'), tx('c', 30, 'janus:run nonsense')], { mints: [], wallets: { burn } });
  assert.deepEqual(runs.map((r) => [r.stage, r.day, r.sig]), [[2, '2026-12-20', 'b'], [1, '2026-12-20', 'a']]);
  assert.deepEqual(runs[1].counts, { paid: 2, buys: 1, burns: 1, pot: 0, errors: 0 });
  assert.deepEqual(coins, {});
});

test('check: $JANUS is judged by its locked route to the rewards wallet', () => {
  const token = (route) => base({ janusToken: true, holders: null, rules: { startAfterHours: 24, janusStartAfterHours: 24, minSol: 0.01 },
    split: { locked: true, janus: false, token: route, shares: [{ role: 'rewards', bps: 10000 }] }, coin: { ...base().coin, symbol: 'JANUS', side: null } });
  const ok = byId(checkList(token(true), NOW));
  assert.equal(ok.split.state, 'ok'); assert.match(ok.split.title, /100% to the rewards wallet/);
  assert.equal(ok.listed.state, 'ok'); assert.equal(ok.keys.state, 'ok');
  assert.equal(ok.side, undefined); assert.equal(ok.holders.state, 'off'); assert.equal(ok.holders.detail, '');
  const no = checkList(token(false), NOW);
  assert.equal(no.at(-1).id, 'split'); assert.equal(no.at(-1).state, 'bad');
});

test('check: a Bear treasury coin shows its part of the SOL short, its stop, and its fund and take days', () => {
  const coin = { ...base().coin, side: 'bear' };
  const bear = { mint: 'M', symbol: 'TEST', pair: 'SOL', decimals: 9, in: '2000000000', funded: '2000000000', cost: '300000000', units: '300000000', value: '345000000', taken: '0', bought: '0', burned: '0',
    events: [{ kind: 'take', t: NOW - H, sig: 's2', usd: '20000000' }, { kind: 'fund', t: NOW - 3 * H, sig: 's1', pair: '2000000000', usd: '300000000' }] };
  const d = base({ coin, bear, bearShort: { stop: '81000000' }, bearRules: { gainPct: 10 }, holders: null,
    split: { locked: true, janus: true, shares: [{ role: 'janus', bps: 1000 }, { role: 'sideTreasury', bps: 3000 }, { role: 'creator', bps: 6000 }] } });
  const c = byId(checkList(d, NOW));
  assert.equal(c.treasury.state, 'ok'); assert.equal(c.treasury.title, 'Bear Side Treasury worth $345 (cost $300)');
  assert.match(c.treasury.detail, /SOL reaches \$81/);
  assert.equal(c.buyback.state, 'off'); assert.equal(c.fees.state, 'ok'); assert.match(c.fees.detail, /2 SOL into its Side Treasury/);
  assert.match(c.keys.detail, /Side Treasury/);
  const texts = dayReport(d).flatMap((x) => x.items.map((i) => i.text));
  assert.ok(texts.includes('Took $20.00 of gain out of the short'));
  assert.ok(texts.includes('Swapped 2 SOL to $300.00 for the SOL short'));
  assert.equal(byId(checkList(base({ coin, bear: { ...bear, units: '0', taken: '0' }, holders: null }), NOW)).treasury.state, 'wait');
});
