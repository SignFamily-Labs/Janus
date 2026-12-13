// Side Treasuries: the books and the plan, read straight from the chain. Pure: the bot (treasury-bot) and the public
// page use the same reading.
//
// A Bull coin paired with a stock can switch on a Side Treasury at launch: its 30% share goes to the public treasury
// wallet, in the stock, instead of the burn wallet. The treasury keeps the stock. Daily the bot books what arrived at
// the stock's live USD price ("janus:treasury-book <mint> <units> <micro-USD per share>"), so each coin's cost is on
// chain. When the coin's shares are worth at least 10% more than they cost (and the gain is worth 0.05 SOL or more),
// the bot spends the gain's worth of shares buying the coin and burns it ("janus:treasury-buyback <mint>",
// "janus:treasury-burn <mint>"). What the shares cost stays invested; only the gain is spent.
import { memosOf, keysOf, burnsIn, boughtIn } from './burn-lib.mjs';

export const TREASURY_RULES = {
  gainPct: 10, // spend the gain once the shares are worth this much more than they cost
  minGainSol: 0.05, // ...and the gain is worth at least this
  keepPct: 1, // spend 1% less than the gain, so price moves during the buy never eat into the cost
};

const tokenDelta = (tx, owner, mint) => {
  const bal = (list) => (list ?? []).filter((b) => b.mint === mint && b.owner === owner).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  return bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
};

// txs: parsed transactions on the treasury wallet. mints: treasury coins; stocks: { [mint]: { mint, decimals } }.
// Returns { coins: { [mint]: { in, booked, costMicroUsd, spent, bought, burned, held, unbooked, events } } }.
// Stock amounts are in the stock's smallest unit; costMicroUsd is what the booked shares cost, in millionths of a USD.
export function readTreasury(txs, { treasury, mints, stocks }) {
  const set = new Set(mints), coins = {}, seen = new Set();
  const coin = (m) => (coins[m] ??= { in: 0n, booked: 0n, costMicroUsd: 0n, spent: 0n, bought: 0n, burned: 0n, events: [] });
  for (const tx of [...txs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0))) {
    if (!tx?.meta || tx.meta.err) continue;
    const sig = tx.transaction.signatures[0]; if (seen.has(sig)) continue; seen.add(sig);
    const t = (tx.blockTime ?? 0) * 1000, logs = (tx.meta.logMessages ?? []).join('\n'), keys = keysOf(tx);
    const memos = memosOf(tx);
    const book = memos.map((m) => /^janus:treasury-book (\S+) (\d+) (\d+)$/.exec(m)).find(Boolean);
    const tag = memos.map((m) => /^janus:treasury-(buyback|burn) (\S+)$/.exec(m)).find(Boolean);
    if (book && set.has(book[1])) {
      const c = coin(book[1]), n = BigInt(book[2]), price = BigInt(book[3]), dec = stocks[book[1]].decimals;
      const cost = (n * price) / 10n ** BigInt(dec);
      c.booked += n; c.costMicroUsd += cost;
      c.events.push({ kind: 'book', sig, t, stock: n, priceMicroUsd: price, costMicroUsd: cost });
    } else if (tag?.[1] === 'buyback' && set.has(tag[2])) {
      const c = coin(tag[2]), gave = -tokenDelta(tx, treasury, stocks[tag[2]].mint), got = boughtIn(tx, tag[2], treasury);
      c.spent += gave; c.bought += got;
      c.events.push({ kind: 'buyback', sig, t, stock: gave, tokens: got });
    } else if (tag?.[1] === 'burn' && set.has(tag[2])) {
      const c = coin(tag[2]), n = burnsIn(tx, tag[2], treasury);
      c.burned += n; c.events.push({ kind: 'burn', sig, t, tokens: n });
    } else if (/Instruction: DistributeCreatorFees/.test(logs)) {
      const m = keys.find((k) => set.has(k)); if (!m) continue;
      const got = tokenDelta(tx, treasury, stocks[m].mint);
      if (got > 0n) { const c = coin(m); c.in += got; c.events.push({ kind: 'in', sig, t, stock: got }); }
    }
  }
  for (const c of Object.values(coins)) {
    c.held = c.in - c.spent;
    c.unbooked = c.in - c.booked;
    c.events.sort((a, b) => b.t - a.t);
  }
  return { coins };
}

// What to spend today for one coin. held, booked: stock units; costMicroUsd: the booked shares' cost; usd: the stock's
// live USD price per share; solPerShare: its SOL price; decimals: the stock's. Only booked shares count, so shares
// that arrived since the last booking never look like a gain. Returns { valueUsd, costUsd, gainUsd, sell, why }.
export function planTreasury({ held, booked, costMicroUsd, usd, solPerShare, decimals, rules = TREASURY_RULES }) {
  const shares = Number(held < booked ? held : booked) / 10 ** decimals, costUsd = Number(costMicroUsd) / 1e6;
  const valueUsd = shares * usd, gainUsd = valueUsd - costUsd, out = { valueUsd, costUsd, gainUsd, sell: 0n, why: '' };
  if (!(usd > 0) || !(solPerShare > 0)) return { ...out, why: 'No live price for the stock: waits for the next run.' };
  if (costUsd <= 0 || gainUsd < (costUsd * rules.gainPct) / 100) return { ...out, why: `Under a ${rules.gainPct}% gain: holds.` };
  const sellShares = (gainUsd / usd) * (1 - rules.keepPct / 100);
  if (sellShares * solPerShare < rules.minGainSol) return { ...out, why: `Gain worth under ${rules.minGainSol} SOL: holds.` };
  return { ...out, sell: BigInt(Math.floor(sellShares * 10 ** decimals)) };
}
