// A coin's buys and sells, read from its parsed transactions: no indexer. A trade is a transaction whose signer's
// balance of the coin went up (buy) or down (sell). SOL is what moved in or out of the curve or pool, the trade's
// value before the trader's network fee.

// events(tx), optional: the trade records the programs logged, as [{ mint, user, sol }] with sol what the trader
// paid (buy) or got (sell), fees included. Without it, SOL falls back to the curve or pool's change.
// tx: a parsed transaction (getParsedTransaction). venues: base58 addresses of the coin's bonding curve and, after
// graduation, its pool (the pool's SOL sits in its wrapped-SOL token account, poolSolVault). A stock-paired coin
// holds its pair in token accounts: curveVault for the curve, poolSolVault for the pool (then the stock's account).
// sol is then in the stock's smallest unit.
export function parseTrade(tx, { mint, curve, curveVault = null, poolSolVault, events }) {
  if (!tx?.meta || tx.meta.err) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === 'string' ? k : k.pubkey?.toBase58?.() ?? String(k.pubkey)));
  const trader = keys[0];
  const coinOf = (list) => (list ?? []).filter((b) => b.mint === mint && b.owner === trader).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const tokens = coinOf(tx.meta.postTokenBalances) - coinOf(tx.meta.preTokenBalances);
  if (tokens === 0n) return null;
  let sol = 0n;
  const held = (vault) => {
    const vi = keys.indexOf(vault);
    const amt = (list) => BigInt((list ?? []).find((b) => b.accountIndex === vi)?.uiTokenAmount.amount ?? 0);
    return vi >= 0 ? amt(tx.meta.postTokenBalances) - amt(tx.meta.preTokenBalances) : 0n;
  };
  const ci = keys.indexOf(curve);
  if (curveVault) sol = held(curveVault);
  else if (ci >= 0) sol = BigInt(tx.meta.postBalances[ci]) - BigInt(tx.meta.preBalances[ci]);
  if (sol === 0n && poolSolVault) sol = held(poolSolVault);
  const launch = (tx.meta.logMessages ?? []).some((l) => /Instruction: CreateV2\b|Instruction: Create\b/.test(l));
  // Prefer the program's own trade record: exact SOL paid or received, trading fees included.
  const ev = (events?.(tx) ?? []).filter((e) => e.mint === mint && e.user === trader);
  if (ev.length) sol = ev.reduce((t, e) => t + e.sol, 0n);
  return {
    sig: tx.transaction.signatures[0], time: (tx.blockTime ?? 0) * 1000, trader,
    side: tokens > 0n ? 'buy' : 'sell', launch, price: ev.length ? ev.at(-1).price ?? null : null,
    tokens: tokens < 0n ? -tokens : tokens, sol: sol < 0n ? -sol : sol,
  };
}

// Merge pages from several addresses (curve, pool) into one newest-first list without repeats.
export function mergeTrades(...lists) {
  const seen = new Set();
  return lists.flat().filter((t) => t && !seen.has(t.sig) && seen.add(t.sig)).sort((a, b) => b.time - a.time);
}
