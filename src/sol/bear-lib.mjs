// Bear Side Treasuries: the books and the plan, read straight from the chain. Pure: the bot (bear-bot) and the
// public pages use the same reading.
//
// A Bear coin can switch on a Side Treasury at launch: its 30% share goes to the public treasury wallet (in its pair:
// SOL or the stock) instead of the burn wallet. Daily the bot swaps what arrived into USDC and puts it into one SOL
// short on Jupiter Perps, owned by the treasury wallet and shared by every Bear treasury coin. Each coin holds units
// of that short, like shares of a fund: "janus:bear-fund <mint> <pair units> <units>" (the USDC it raised is read from
// the swap itself). The short is kept at about 1x: no more short exposure than the treasury is worth. A standing stop
// on chain closes it if SOL rises 40% above the average entry; the bot opens it again the next day.
// When a coin's units are worth at least 10% more than they cost (and the gain is worth $5 or more), the bot takes the
// gain out in USDC, swaps it into the coin's pair, buys the coin and burns it ("janus:bear-take <mint> <units>",
// "janus:bear-buyback <mint>", "janus:bear-burn <mint>"). What the units cost stays invested; only the gain is spent.
// Amounts in USD are micro-USD (USDC's 6 decimals).
import { memosOf, keysOf, burnsIn, boughtIn } from './burn-lib.mjs';

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const BEAR_RULES = {
  gainPct: 10, // take the gain once a coin's units are worth this much more than they cost
  minGainMicroUsd: 5_000_000n, // ...and the gain is worth at least $5
  keepPct: 1, // take 1% less than the gain, so fees and price moves never eat into the cost
  stopPct: 40, // the standing stop: SOL this far above the short's average entry closes it
  minFundMicroUsd: 1_000_000n, // arrivals worth under $1 wait for a later day
  minShortMicroUsd: 10_000_000n, // Jupiter's least collateral for a new position: $10
};

const tokenDelta = (tx, owner, mint) => {
  const bal = (list) => (list ?? []).filter((b) => b.mint === mint && b.owner === owner).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  return bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
};
// SOL into a wallet that did not pay the fee (the payout is sent by the burn bot).
const lamportDelta = (tx, owner) => {
  const i = keysOf(tx).indexOf(owner);
  return i < 0 ? 0n : BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]);
};

// txs: parsed transactions on the treasury wallet. coins: { [mint]: { pair: SOL or stock mint, sol: bool } } for Bear
// treasury coins. Returns { coins: { [mint]: { in, funded, costMicroUsd, units, takenUnits, takenMicroUsd, bought,
// burned, unfunded, events } }, units, stops: [{ t, sig }] }. Pair amounts in lamports or the stock's smallest unit.
export function readBear(txs, { treasury, coins: list }) {
  const coins = {}, seen = new Set(), stops = [];
  const coin = (m) => (coins[m] ??= { in: 0n, funded: 0n, costMicroUsd: 0n, units: 0n, takenUnits: 0n, takenMicroUsd: 0n, bought: 0n, burned: 0n, events: [] });
  let units = 0n;
  for (const tx of [...txs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0))) {
    if (!tx?.meta || tx.meta.err) continue;
    const sig = tx.transaction.signatures[0]; if (seen.has(sig)) continue; seen.add(sig);
    const t = (tx.blockTime ?? 0) * 1000, logs = (tx.meta.logMessages ?? []).join('\n'), keys = keysOf(tx), memos = memosOf(tx);
    const fund = memos.map((m) => /^janus:bear-fund (\S+) (\d+) (\d+)$/.exec(m)).find(Boolean);
    const take = memos.map((m) => /^janus:bear-take (\S+) (\d+)$/.exec(m)).find(Boolean);
    const tag = memos.map((m) => /^janus:bear-(buyback|burn) (\S+)$/.exec(m)).find(Boolean);
    if (fund && list[fund[1]]) {
      const c = coin(fund[1]), pair = BigInt(fund[2]), u = BigInt(fund[3]), usd = tokenDelta(tx, treasury, USDC);
      c.funded += pair; c.units += u; c.costMicroUsd += usd > 0n ? usd : 0n; units += u;
      c.events.push({ kind: 'fund', sig, t, pair, usd, units: u });
    } else if (take && list[take[1]]) {
      const c = coin(take[1]), u = BigInt(take[2]), usd = -tokenDelta(tx, treasury, USDC);
      c.units -= u; c.takenUnits += u; c.takenMicroUsd += usd > 0n ? usd : 0n; units -= u;
      c.events.push({ kind: 'take', sig, t, usd, units: u });
    } else if (tag?.[1] === 'buyback' && list[tag[2]]) {
      const c = coin(tag[2]), got = boughtIn(tx, tag[2], treasury);
      c.bought += got; c.events.push({ kind: 'buyback', sig, t, tokens: got });
    } else if (tag?.[1] === 'burn' && list[tag[2]]) {
      const c = coin(tag[2]), n = burnsIn(tx, tag[2], treasury);
      c.burned += n; c.events.push({ kind: 'burn', sig, t, tokens: n });
    } else if (/Instruction: DistributeCreatorFees/.test(logs)) {
      const m = keys.find((k) => list[k]); if (!m) continue;
      const got = list[m].sol ? lamportDelta(tx, treasury) : tokenDelta(tx, treasury, list[m].pair);
      if (got > 0n) { const c = coin(m); c.in += got; c.events.push({ kind: 'in', sig, t, pair: got }); }
    } else if (/Instruction: DecreasePositionWithTpsl/.test(logs) && tokenDelta(tx, treasury, USDC) > 0n) {
      stops.push({ t, sig, usd: tokenDelta(tx, treasury, USDC) }); // the standing stop fired (Jupiter's keeper)
    }
  }
  for (const c of Object.values(coins)) { c.unfunded = c.in - c.funded; c.events.sort((a, b) => b.t - a.t); }
  return { coins, units, stops: stops.reverse() };
}

// The treasury's worth (micro-USD): idle USDC, plus USDC in requests not yet filled, plus what closing the short
// would pay back.
export const navOf = ({ idle = 0n, pending = 0n, short = 0n }) => idle + pending + short;

// Units for new USDC: worth their share of the treasury at today's value (the first coin's units are its micro-USD).
export const unitsFor = (usd, { units, nav }) => (units > 0n && nav > 0n ? (usd * units) / nav : usd);

// One coin's standing: { value, cost, gain, take (micro-USD), takeUnits, why }.
export function planBear({ units, costMicroUsd }, { units: total, nav }, rules = BEAR_RULES) {
  const value = total > 0n ? (units * nav) / total : 0n, gain = value - costMicroUsd, out = { value, cost: costMicroUsd, gain, take: 0n, takeUnits: 0n, why: '' };
  if (units <= 0n || costMicroUsd <= 0n) return { ...out, why: 'Nothing in the short yet.' };
  if (gain * 100n < costMicroUsd * BigInt(rules.gainPct)) return { ...out, why: `Under a ${rules.gainPct}% gain: holds.` };
  if (gain < rules.minGainMicroUsd) return { ...out, why: `Gain worth under $${Number(rules.minGainMicroUsd) / 1e6}: holds.` };
  const take = (gain * BigInt(100 - rules.keepPct)) / 100n;
  return { ...out, take, takeUnits: (take * total) / nav };
}

// How to move the short toward 1x after the day's arrivals and takes. value: what the treasury is worth; size: the
// short's size now; idle: USDC on hand to put in. Returns { sizeDelta, collateral } for an increase, or null.
export function planShort({ value, size, idle, open }, rules = BEAR_RULES) {
  if (idle < (open ? 1_000_000n : rules.minShortMicroUsd)) return null;
  const target = value > size ? value - size : 0n; // the short grows to the treasury's worth, never past it
  const sizeDelta = target < idle ? target : idle;
  return sizeDelta < 1_000_000n ? null : { sizeDelta, collateral: idle };
}

// The stop price (micro-USD) for an average entry.
export const stopPriceFor = (entry, rules = BEAR_RULES) => (entry * BigInt(100 + rules.stopPct)) / 100n;
