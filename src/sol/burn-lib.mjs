// Buyback & burn ledger, read straight from the chain: the bot and the public page use the same reading, so they
// can't disagree. Pure: give it parsed transactions, get the books.
//
// Money in: a fee payout (DistributeCreatorFees) that credits the burn wallet, one coin per transaction, so every
// lamport is tied to its coin; and, for $JANUS, the rewards wallet's daily split, which sends $JANUS's buyback share.
// Money out: the bot's buyback and burn transactions, tagged with a public memo "janus:buyback <mint>" or
// "janus:burn <mint>". SOL used counts network fees, and the token account's rent comes back when the burn closes it.

export const RULES = {
  startAfterMs: 48 * 3600e3, // a coin's buybacks start 48 h after its first trade
  janusStartAfterMs: 24 * 3600e3, // $JANUS's own start 24 h after it goes live (the team burns its 1% before then)
  minLamports: 10_000_000n, // below 0.01 SOL waiting, roll over to the next day
  chunks: 3, // the day's buy is split into up to this many buys
  chunkMinLamports: 50_000_000n, // ...but no buy smaller than 0.05 SOL when splitting
};

// $JANUS's own fees: 60% creator slot to the rewards wallet, split so $JANUS's totals come out 40 / 35 / 25.
// Of the creator slot: 10/60 to buyback (with the 30% burn share: 40), 35/60 to the community pot, 15/60 to the
// treasury (with Janus's 10%: 25).
export const JANUS_SPLIT = { buyback: 10n, pot: 35n, treasury: 15n, of: 60n };
export function splitRewards(lamports) {
  const buyback = (lamports * JANUS_SPLIT.buyback) / JANUS_SPLIT.of, pot = (lamports * JANUS_SPLIT.pot) / JANUS_SPLIT.of;
  return { buyback, pot, treasury: lamports - buyback - pot };
}

const keyOf = (k) => (typeof k === 'string' ? k : k.pubkey?.toBase58?.() ?? String(k.pubkey ?? k));
const keysOf = (tx) => tx.transaction.message.accountKeys.map(keyOf);
const delta = (tx, addr) => { const i = keysOf(tx).indexOf(addr); return i < 0 ? 0n : BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]); };
export const memosOf = (tx) => {
  const out = [];
  const all = [...(tx.transaction.message.instructions ?? []), ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)];
  for (const ix of all) if ((ix.program === 'spl-memo' || keyOf(ix.programId ?? '') === MEMO) && typeof ix.parsed === 'string') out.push(ix.parsed);
  return out;
};
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const burnsIn = (tx, mint, authority = null) => {
  let n = 0n;
  const all = [...(tx.transaction.message.instructions ?? []), ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)];
  for (const ix of all) { const p = ix.parsed; if (p && (p.type === 'burn' || p.type === 'burnChecked') && p.info?.mint === mint && (!authority || p.info.authority === authority || p.info.multisigAuthority === authority)) n += BigInt(p.info.amount ?? p.info.tokenAmount?.amount ?? 0); }
  return n;
};
const boughtIn = (tx, mint, owner) => {
  const bal = (list) => (list ?? []).filter((b) => b.mint === mint && b.owner === owner).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  return bal(tx.meta.postTokenBalances) - bal(tx.meta.preTokenBalances);
};

// txs: parsed transactions touching the burn wallet or the rewards wallet (any order, repeats fine).
// mints: base58 mints of Janus coins. wallets: { burn, rewards?, pot?, treasury?, team? }; janusMint: $JANUS, if launched.
// Team burns: any burn of $JANUS signed by the team wallet (its 1% launch buy, burned in two tranches), counted apart.
// Returns { coins: { [mint]: { in, spent, available, bought, burned, events: [...] } }, rewards: { in, split: [...] } }.
export function readLedger(txs, { mints, wallets, janusMint = null }) {
  const set = new Set(mints), coins = {}, seen = new Set();
  const coin = (m) => (coins[m] ??= { in: 0n, spent: 0n, bought: 0n, burned: 0n, teamBurned: 0n, events: [] });
  const rewards = { in: 0n, split: [] };
  for (const tx of [...txs].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0))) {
    if (!tx?.meta || tx.meta.err) continue;
    const sig = tx.transaction.signatures[0]; if (seen.has(sig)) continue; seen.add(sig);
    const t = (tx.blockTime ?? 0) * 1000, logs = (tx.meta.logMessages ?? []).join('\n'), keys = keysOf(tx), memos = memosOf(tx);
    const tag = memos.map((m) => /^janus:(buyback|burn|split) ?(\S*)/.exec(m)).find(Boolean);
    const teamBurn = janusMint && wallets.team ? burnsIn(tx, janusMint, wallets.team) : 0n;
    if (teamBurn > 0n) {
      const c = coin(janusMint); c.teamBurned += teamBurn; c.events.push({ kind: 'team-burn', sig, t, sol: 0n, tokens: teamBurn });
    } else if (tag?.[1] === 'buyback' && set.has(tag[2])) {
      const c = coin(tag[2]), used = -delta(tx, wallets.burn), got = boughtIn(tx, tag[2], wallets.burn);
      c.spent += used; c.bought += got; c.events.push({ kind: 'buyback', sig, t, sol: used, tokens: got });
    } else if (tag?.[1] === 'burn' && set.has(tag[2])) {
      const c = coin(tag[2]), used = -delta(tx, wallets.burn), n = burnsIn(tx, tag[2]);
      c.spent += used; c.burned += n; c.events.push({ kind: 'burn', sig, t, sol: used, tokens: n });
    } else if (tag?.[1] === 'split' && wallets.rewards) {
      const toBurn = delta(tx, wallets.burn), toPot = wallets.pot ? delta(tx, wallets.pot) : 0n, toTreasury = wallets.treasury ? delta(tx, wallets.treasury) : 0n;
      rewards.split.push({ sig, t, buyback: toBurn, pot: toPot, treasury: toTreasury });
      if (janusMint && toBurn > 0n) { const c = coin(janusMint); c.in += toBurn; c.events.push({ kind: 'in', from: 'rewards', sig, t, sol: toBurn }); }
    } else if (/Instruction: DistributeCreatorFees/.test(logs)) {
      const m = keys.find((k) => set.has(k)); if (!m) continue;
      const toBurn = delta(tx, wallets.burn);
      if (toBurn > 0n) { const c = coin(m); c.in += toBurn; c.events.push({ kind: 'in', from: 'fees', sig, t, sol: toBurn }); }
      if (wallets.rewards && m === janusMint) { const r = delta(tx, wallets.rewards); if (r > 0n) rewards.in += r; }
    }
  }
  for (const c of Object.values(coins)) { c.available = c.in - c.spent; c.events.sort((a, b) => b.t - a.t); }
  return { coins, rewards };
}

// What the bot should do today for one coin. firstTradeAt: ms; available: lamports waiting; now: ms.
// Returns { ok, why, buys: [lamports] }.
export function planBuyback({ firstTradeAt, available, now, rules = RULES, janus = false }) {
  const wait = janus ? rules.janusStartAfterMs : rules.startAfterMs;
  if (!firstTradeAt || now - firstTradeAt < wait) return { ok: false, why: `Buybacks start ${wait / 3600e3} hours after the first trade.`, buys: [] };
  if (available < rules.minLamports) return { ok: false, why: 'Less than 0.01 SOL waiting: rolls over to the next day.', buys: [] };
  const n = BigInt(Math.max(1, Math.min(rules.chunks, Number(available / rules.chunkMinLamports))));
  const each = available / n, buys = Array.from({ length: Number(n) }, (_, i) => (i === Number(n) - 1 ? available - each * (n - 1n) : each));
  return { ok: true, why: '', buys };
}
