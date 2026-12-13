// The launch check: what the check page says about one coin, from the server's checkNow data. No DOM, so it is tested.
// Each check is { id, state, title, detail }: state ok (done), wait (not yet, and that is expected), bad (needs a fix)
// or off (does not apply to this coin).

const DAY = 864e5;
export const amountText = (raw, decimals, unit) => {
  const n = Number(raw ?? 0) / 10 ** (decimals ?? 9);
  return `${n === 0 ? '0' : n < 0.0001 ? n.toExponential(2) : +n.toPrecision(4)} ${unit}`;
};
const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const ROLE = { janus: 'Janus', burn: 'Buyback and burn', sideTreasury: 'Side Treasury', holders: 'Holders', rewards: '$JANUS rewards wallet', creator: 'Creator' };

export function checkList(d, now = Date.now()) {
  const out = [], add = (id, state, title, detail = '') => out.push({ id, state, title, detail });
  const c = d.coin, unit = c?.pair ?? d.curve?.pair ?? 'SOL', dec = c?.decimals ?? 9;
  const holderPct = d.holders?.holderPct ?? 0, bear = !!d.bear, treasury = !!d.treasury || bear;
  const usd = (m) => '$' + (Number(m ?? 0) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 });

  if (!d.curve) { add('coin', 'bad', 'No coin at this address', 'Check the mint address: there is no bonding curve for it on ' + d.net + '.'); return out; }
  add('coin', d.curve.pair ? 'ok' : 'bad', d.curve.pair ? `Coin is on chain, paired with ${d.curve.pair}` : 'Coin is on chain, but its pair is not one Janus lists',
    d.curve.complete ? 'Its curve is complete: it has graduated to a pool.' : 'Still on its bonding curve.');

  // $JANUS: launched outside Janus, its whole creator fee locked to the rewards wallet, split there 40 / 35 / 25.
  if (d.janusToken) {
    const ok = !!d.split?.token;
    add('split', ok ? 'ok' : 'bad', ok ? '$JANUS fee route locked: 100% to the rewards wallet' : '$JANUS fee route is not locked yet',
      ok ? 'The rewards wallet splits it daily: 40% buyback and burn, 35% community pot, 25% treasury.' : 'The team wallet locks it on the $JANUS setup page.');
    if (!ok) return out;
    add('listed', c ? 'ok' : 'bad', c ? 'On the public books' : 'Not on the books yet', c ? '' : 'Try again in a minute.');
    if (!c) return out;
    const keys = [['burn', d.bot.burnKey], ['rewards', d.bot.rewardsKey]].filter(([, v]) => v !== 'ok').map(([k]) => k);
    add('keys', d.bot.secret && !keys.length ? 'ok' : 'bad', d.bot.secret && !keys.length ? 'The bot has the burn and rewards keys' : 'The bot is missing a key', keys.length ? `Not ready: ${keys.join(', ')}.` : '');
  } else if (!d.split) add('split', 'bad', 'No fee split', 'The split was never locked, so this is not a Janus coin. A launch locks it in its second transaction.');
  else {
    const shares = d.split.shares.map((x) => `${ROLE[x.role]} ${+(x.bps / 100).toFixed(1)}%`).join(' · ');
    add('split', d.split.janus && d.split.locked ? 'ok' : 'bad',
      !d.split.locked ? 'Fee split is not locked' : d.split.janus ? 'Fee split is Janus’s, locked' : 'Fee split is locked, but it is not Janus’s', shares);
  }
  if (!d.janusToken && (!d.split?.janus || !d.split.locked)) return out;
  if (!d.janusToken) {
    add('listed', c ? 'ok' : 'bad', c ? 'Listed on Janus' : 'Not listed on Janus', c ? `$${c.symbol} shows on the board and in the books.` : 'The split is right, but the coin did not load: try again in a minute.');
    if (!c) return out;
    add('side', c.side ? 'ok' : 'bad', c.side ? `On the ${c.side === 'bull' ? 'Bull' : 'Bear'} side` : 'No side in its details', c.side ? '' : 'Its details have no Bull or Bear side, so it sits outside both boards.');

    // The bot: its keys, then its last run receipt.
    const keys = [['burn', d.bot.burnKey], ...(holderPct ? [['holders', d.bot.holdersKey]] : []), ...(treasury ? [['Side Treasury', d.bot.treasuryKey]] : [])];
    const badKeys = keys.filter(([, v]) => v !== 'ok').map(([k]) => k);
    add('keys', d.bot.secret && !badKeys.length ? 'ok' : 'bad', d.bot.secret && !badKeys.length ? 'The bot has every key this coin needs' : 'The bot is missing a key',
      !d.bot.secret ? 'CRON_SECRET is not set.' : badKeys.length ? `Not ready: ${badKeys.join(', ')}.` : keys.map(([k]) => k).join(', ') + '.');
  }
  const last = (d.runs ?? []).find((r) => r.stage === 1);
  if (!last) add('run', 'wait', 'No daily run receipt yet', 'The bot leaves a receipt on chain after each daily run, at a random hour.');
  else add('run', now - last.t < 26 * 36e5 ? 'ok' : 'bad', `Daily run: last ${when(last.t)}`, last.counts.errors ? `${last.counts.errors} step${last.counts.errors > 1 ? 's' : ''} failed in that run.` : 'No failed steps.');

  // Fees reaching Janus's wallets for this coin.
  const fees = treasury ? BigInt((bear ? d.bear : d.treasury).in) : BigInt(c.in) + BigInt(d.holders?.in ?? 0); // for $JANUS: its 40% from the rewards split
  add('fees', fees > 0n ? 'ok' : 'wait', fees > 0n ? 'Fees are being paid out' : 'No fees paid out yet',
    fees > 0n ? (treasury ? `${amountText((bear ? d.bear : d.treasury).in, dec, unit)} into its Side Treasury.` : `${amountText(c.in, dec, unit)} to buyback and burn${holderPct ? `, ${amountText(d.holders.in, 9, 'SOL')} for holders` : ''}.`)
      : 'The bot pays out every coin’s fees in its daily run, once trades have earned some.');

  // Buybacks (not for a Side Treasury coin: its 30% builds the treasury instead).
  const starts = (c.launchedAt ?? now) + ((d.janusToken ? d.rules?.janusStartAfterHours : d.rules?.startAfterHours) ?? 24) * 36e5;
  const buys = (c.events ?? []).filter((e) => e.kind === 'buyback');
  if (treasury) add('buyback', 'off', 'No daily buybacks', 'This coin’s 30% builds its Side Treasury instead.');
  else if (buys.length) add('buyback', 'ok', `Bought back and burned: ${buys.length} buy${buys.length > 1 ? 's' : ''}`, `Last ${when(buys[0].t)}. ${amountText(c.burned, 6, '$' + c.symbol)} burned in all.`);
  else if (now < starts) add('buyback', 'wait', `Buybacks start ${when(starts)}`, '24 hours after launch, then daily at a random hour.');
  else add('buyback', 'wait', 'No buyback yet', `One runs once ${d.rules?.minSol ?? 0.01} SOL or more waits for this coin. Waiting now: ${amountText(c.waiting, dec, unit)}.`);

  // Holder rewards.
  if (!holderPct) add('holders', 'off', 'No holder rewards', d.janusToken ? '' : 'The creator kept the whole share.');
  else if (d.holders.payouts) add('holders', 'ok', `Holders paid ${d.holders.payouts} time${d.holders.payouts > 1 ? 's' : ''}`, `${amountText(d.holders.paid, 9, 'SOL')} to ${d.holders.recipients} wallet payments. Waiting: ${amountText(d.holders.waiting, 9, 'SOL')}.`);
  else add('holders', 'wait', `Holder rewards ${holderPct}% of fees: none paid yet`, `Paid the hour after the daily run, once 0.01 SOL waits. Waiting: ${amountText(d.holders.waiting, 9, 'SOL')}${BigInt(d.holders.stockWaiting ?? 0) > 0n ? ` and ${amountText(d.holders.stockWaiting, dec, unit)} to swap` : ''}.`);

  // Side Treasury: a Bear coin's is its part of the shared SOL short.
  if (!treasury) add('treasury', 'off', 'No Side Treasury');
  else if (bear) {
    const t = d.bear, sh = d.bearShort, stop = sh?.stop ? ` The stop closes the short if SOL reaches ${usd(sh.stop)}.` : '';
    if (BigInt(t.units) === 0n && BigInt(t.taken) === 0n) add('treasury', 'wait', 'Bear Side Treasury: nothing in the short yet', 'Arrivals are swapped to USDC and added to the SOL short two hours after the daily run.');
    else add('treasury', 'ok', `Bear Side Treasury worth ${usd(t.value)} (cost ${usd(t.cost)})`,
      `Its part of the treasury’s SOL short.${stop} ${BigInt(t.burned) > 0n ? `Gains burned ${amountText(t.burned, 6, '$' + c.symbol)}.` : `No gain spent yet: it buys back once its part is worth ${d.bearRules?.gainPct ?? 10}% more than it cost.`}`);
  } else {
    const t = d.treasury, booked = BigInt(t.booked);
    if (booked === 0n) add('treasury', 'wait', 'Side Treasury: no shares booked yet', 'Each arrival is booked at the stock’s live price the hour after the daily run.');
    else {
      const cost = Number(t.costMicroUsd) / 1e6, perShare = cost / (Number(booked) / 10 ** dec);
      add('treasury', 'ok', `Side Treasury holds ${amountText(t.held, dec, unit)}`, `Booked ${amountText(t.booked, dec, unit)} at $${perShare.toFixed(2)} a share on average. ${BigInt(t.burned) > 0n ? `Gains burned ${amountText(t.burned, 6, '$' + c.symbol)}.` : 'No gain spent yet: it buys back once the shares are worth 10% more.'}`);
    }
  }
  return out;
}

// Everything the bot did for this coin, by UTC day, newest first: [{ day, items: [{ t, text, sig }] }]. Run receipts
// are listed too (they cover all coins).
export function dayReport(d) {
  const c = d.coin; if (!c) return [];
  const unit = c.pair ?? 'SOL', dec = c.decimals ?? 9, sym = '$' + c.symbol, items = [];
  const add = (t, text, sig) => items.push({ t, text, sig });
  for (const e of c.events ?? []) {
    if (e.kind === 'in') add(e.t, `Fees in for buyback and burn: ${amountText(e.sol, dec, unit)}`, e.sig);
    else if (e.kind === 'buyback') add(e.t, `Bought back ${amountText(e.tokens, 6, sym)} for ${amountText(e.sol, dec, unit)}`, e.sig);
    else if (e.kind === 'burn') add(e.t, `Burned ${amountText(e.tokens, 6, sym)}`, e.sig);
  }
  for (const e of d.holders?.events ?? []) {
    if (e.kind === 'in') add(e.t, e.stock != null ? `Holder share in: ${amountText(e.stock, dec, unit)}` : `Holder share in: ${amountText(e.sol, 9, 'SOL')}`, e.sig);
    else if (e.kind === 'swap') add(e.t, `Holder share swapped: ${amountText(e.stock, dec, unit)} → ${amountText(e.sol, 9, 'SOL')}`, e.sig);
    else if (e.kind === 'paid') add(e.t, `Paid holders ${amountText(e.sol, 9, 'SOL')} across ${e.wallets} wallets`, e.sig);
  }
  for (const e of d.treasury?.events ?? []) {
    if (e.kind === 'in') add(e.t, `Side Treasury in: ${amountText(e.stock, dec, unit)}`, e.sig);
    else if (e.kind === 'book') add(e.t, `Booked ${amountText(e.stock, dec, unit)} at $${(Number(e.priceMicroUsd) / 1e6).toFixed(2)} a share`, e.sig);
    else if (e.kind === 'buyback') add(e.t, `Gain bought back ${amountText(e.tokens, 6, sym)} for ${amountText(e.stock, dec, unit)}`, e.sig);
    else if (e.kind === 'burn') add(e.t, `Side Treasury burned ${amountText(e.tokens, 6, sym)}`, e.sig);
  }
  const $ = (m) => '$' + (Number(m ?? 0) / 1e6).toFixed(2);
  for (const e of d.bear?.events ?? []) {
    if (e.kind === 'in') add(e.t, `Bear Side Treasury in: ${amountText(e.pair, dec, unit)}`, e.sig);
    else if (e.kind === 'fund') add(e.t, `Swapped ${amountText(e.pair, dec, unit)} to ${$(e.usd)} for the SOL short`, e.sig);
    else if (e.kind === 'take') add(e.t, `Took ${$(e.usd)} of gain out of the short`, e.sig);
    else if (e.kind === 'buyback') add(e.t, `Gain bought back ${amountText(e.tokens, 6, sym)}`, e.sig);
    else if (e.kind === 'burn') add(e.t, `Bear Side Treasury burned ${amountText(e.tokens, 6, sym)}`, e.sig);
  }
  const since = (c.launchedAt ?? 0) - DAY;
  for (const r of d.runs ?? []) {
    if (r.t < since) continue;
    const n = r.counts ?? {}, did = Object.entries(n).filter(([k, v]) => k !== 'errors' && v).map(([k, v]) => `${k} ${v}`).join(', ');
    add(r.t, `Daily run${r.stage === 2 ? ', holders and Bull treasuries' : r.stage === 3 ? ', Bear treasuries' : ''}: ${did || 'nothing to do'}${n.errors ? ` · ${n.errors} failed` : ''} (all coins)`, r.sig);
  }
  const days = new Map();
  for (const it of items.sort((a, b) => b.t - a.t)) {
    const day = new Date(it.t).toISOString().slice(0, 10);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(it);
  }
  return [...days].map(([day, list]) => ({ day, items: list }));
}
