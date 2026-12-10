// Pure helpers for creator-fee and holder-reward claims on Montra pools. No network, no wallet: easy to test.
export const HOLDERS = '0x0000000000000000000000000000000000000001';
const eq = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Which fee stream, if any, this account can claim on a coin, and how to pay it out.
//   split:   the account owns a slot of the coin's FeeSplitter (creator, Janus, any slot)
//   direct:  the account is the pool's recipient itself (a coin launched without a split)
//   null:    the account has no creator-side stream here
export function creatorRoute(coin, account) {
  if (!account) return null;
  const s = coin.splitter;
  if (coin.recipientKind === 'splitter' && s?.recipients?.length) {
    const i = s.recipients.findIndex((r) => eq(r, account));
    return i < 0 ? null : { kind: 'split', splitter: s.address, share: Number(s.shares[i]) };
  }
  if (eq(coin.recipient, account)) return { kind: 'direct', share: 10000 };
  return null;
}

// The holders' slot of a split (the coin's own address stands in for its holders), in basis points.
export function holderShare(coin) {
  if (coin.recipientKind === 'holders') return 10000;
  const s = coin.splitter; if (!s?.recipients?.length) return 0;
  return s.recipients.reduce((n, r, i) => n + (eq(r, coin.address) || eq(r, HOLDERS) ? Number(s.shares[i]) : 0), 0);
}

// What a slot can take now: what the splitter already owes it, plus its share of what still sits in the pool.
export function slotClaimable({ owed = 0n, poolClaimable = 0n, share = 0 }) {
  return BigInt(owed) + (BigInt(poolClaimable) * BigInt(share)) / 10000n;
}

// The transactions a split-slot claim needs, in order. Divide first only when the pool holds something.
export function splitSteps({ owed = 0n, poolClaimable = 0n }) {
  const steps = [];
  if (BigInt(poolClaimable) > 0n) steps.push('distribute');
  if (BigInt(owed) > 0n || BigInt(poolClaimable) > 0n) steps.push('collect');
  return steps;
}

// Dust filter: below this many base units there is nothing worth a transaction (0.000001 of an 18-decimal asset).
export const worth = (n, decimals = 18) => BigInt(n) >= 10n ** BigInt(Math.max(0, decimals - 6));
