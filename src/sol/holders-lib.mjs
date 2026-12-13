// Holder rewards: the books and the daily plan, read straight from the chain. Pure: the bot (holders-bot) and the
// public page use the same reading.
//
// A coin whose creator gave holders part of their share sends that part to the public holders wallet with every fee
// payout (one coin per payout transaction, so every lamport is tied to its coin). Daily, at the run's secret hour, the
// bot pays each coin's waiting SOL to its holders, pro rata to what each wallet holds then. A stock-paired coin's part
// arrives in the stock; the bot swaps it to SOL first. Memos: "janus:holders <mint>" on a payout,
// "janus:holders-swap <mint>" on a swap.
import { memosOf, keysOf, delta } from './burn-lib.mjs';

export const HOLDER_RULES = {
  minPayLamports: 1_000_000n, // a wallet's payout under 0.001 SOL waits (a transfer to an empty wallet needs ~0.0009)
  minRunLamports: 10_000_000n, // a coin pays out once 0.01 SOL is waiting
  maxRecipients: 300, // the largest holders first, per coin per day
  perTx: 16, // transfers per transaction
  minSwapSol: 0.01, // a stock coin's stock is swapped once worth this much
};

const tokenDelta = (tx, owner, mint) => {
  const bal = (list) => (list ?? []).filter((b) => b.mint === mint && b.owner === owner).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  return bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
};

// txs: parsed transactions on the holders wallet. mints: coins with a holder share; stocks: { [mint]: stock mint }.
// Returns { coins: { [mint]: { in, stockIn, stockSwapped, swappedIn, paid, payouts, recipients, available, stockWaiting,
// events } } }. Amounts in lamports, stock amounts in the stock's smallest unit.
export function readHolders(txs, { holders, mints, stocks = {} }) {
  const set = new Set(mints), coins = {}, seen = new Set();
  const coin = (m) => (coins[m] ??= { in: 0n, stockIn: 0n, stockSwapped: 0n, swappedIn: 0n, paid: 0n, payouts: 0, recipients: 0, events: [] });
  for (const tx of [...txs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0))) {
    if (!tx?.meta || tx.meta.err) continue;
    const sig = tx.transaction.signatures[0]; if (seen.has(sig)) continue; seen.add(sig);
    const t = (tx.blockTime ?? 0) * 1000, logs = (tx.meta.logMessages ?? []).join('\n'), keys = keysOf(tx);
    const tag = memosOf(tx).map((m) => /^janus:(holders|holders-swap) (\S+)$/.exec(m)).find(Boolean);
    if (tag?.[1] === 'holders' && set.has(tag[2])) {
      const c = coin(tag[2]), out = -delta(tx, holders);
      const to = [...new Set(keys)].filter((k) => k !== holders && delta(tx, k) > 0n);
      c.paid += out; c.payouts++; c.recipients += to.length;
      c.events.push({ kind: 'paid', sig, t, sol: out, wallets: to.length });
    } else if (tag?.[1] === 'holders-swap' && set.has(tag[2]) && stocks[tag[2]]) {
      const c = coin(tag[2]), gave = -tokenDelta(tx, holders, stocks[tag[2]]), got = delta(tx, holders);
      c.stockSwapped += gave; c.swappedIn += got;
      c.events.push({ kind: 'swap', sig, t, sol: got, stock: gave });
    } else if (/Instruction: DistributeCreatorFees/.test(logs)) {
      const m = keys.find((k) => set.has(k)); if (!m) continue;
      const c = coin(m);
      if (stocks[m]) {
        const got = tokenDelta(tx, holders, stocks[m]);
        if (got > 0n) { c.stockIn += got; c.events.push({ kind: 'in', sig, t, sol: 0n, stock: got }); }
      } else {
        const got = delta(tx, holders);
        if (got > 0n) { c.in += got; c.events.push({ kind: 'in', sig, t, sol: got }); }
      }
    }
  }
  for (const c of Object.values(coins)) {
    c.available = c.in + c.swappedIn - c.paid;
    c.stockWaiting = c.stockIn - c.stockSwapped;
    c.events.sort((a, b) => b.t - a.t);
  }
  return { coins };
}

// Who gets what today. available: the coin's waiting lamports; balances: [{ owner, amount }] (raw coin units, any
// order; repeats per owner are added up); exclude: owners that never get holder rewards (the curve, the pool, Janus's
// wallets, the creator). Each wallet's part is pro rata to its share of all counted holdings; parts under the minimum
// wait (they stay in the coin's balance for a later day), as do holders past the recipient cap.
// fee: lamports a transaction costs, taken from the coin's balance. Returns { pay: [{ owner, lamports }], total, held }.
export function planHolders({ available, balances, exclude = [], rules = HOLDER_RULES, fee = 5_000n }) {
  const skip = new Set(exclude), by = new Map();
  for (const b of balances) if (!skip.has(b.owner) && BigInt(b.amount) > 0n) by.set(b.owner, (by.get(b.owner) ?? 0n) + BigInt(b.amount));
  const held = [...by.values()].reduce((s, x) => s + x, 0n);
  if (available < rules.minRunLamports || held === 0n) return { pay: [], total: 0n, held };
  const ranked = [...by].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : a[0] < b[0] ? -1 : 1)).slice(0, rules.maxRecipients);
  // Network fees come out first, for as many transactions as the payout could need.
  const txs = BigInt(Math.ceil(ranked.length / rules.perTx)), pot = available - txs * fee;
  if (pot <= 0n) return { pay: [], total: 0n, held };
  const pay = [];
  for (const [owner, amt] of ranked) {
    const lamports = (pot * amt) / held;
    if (lamports >= rules.minPayLamports) pay.push({ owner, lamports });
  }
  return { pay, total: pay.reduce((s, p) => s + p.lamports, 0n), held };
}
