// $JANUS: the token and the ecosystem, plus the public buyback & burn books, read live from chain by the server.
import { mountChrome, reveal, h, fmt } from '../../site/js/common.js';
import { solHeader } from './header.mjs';
import { solWallet } from './wallet.mjs';
import { fmtSol } from './board.mjs';
import { formatAmount } from '../trade-lib.mjs';

mountChrome('/janus');
solHeader();
solWallet.restore();
reveal();

const body = document.getElementById('books-body');
const sol = (lamports) => fmtSol(Number(lamports) / 1e9);
// A coin's amount in its own pair: SOL, or a stock coin's stock.
const inPair = (c, raw) => fmtSol(Number(raw) / 10 ** (c.decimals ?? 9), c.pair ?? 'SOL');
const tok = (raw) => formatAmount(BigInt(raw), 6, 0);
const short = (a) => a.slice(0, 4) + '…' + a.slice(-4);
const DAY = 864e5;

async function books() {
  const [cfg, b] = await Promise.all([
    fetch('/sol.json').then((r) => r.json()),
    fetch('/api/sol/burns').then((r) => { if (!r.ok) throw new Error('books ' + r.status); return r.json(); }),
  ]);
  const q = cfg.net === 'devnet' ? '?cluster=devnet' : '';
  const link = (kind, id, text) => h('a', { href: `${cfg.explorer}/${kind}/${id}${q}`, target: '_blank', rel: 'noopener noreferrer', text: text ?? short(id) + ' ↗' });
  const byMint = Object.fromEntries(b.coins.map((c) => [c.mint, c]));
  const J = b.janusMint ? byMint[b.janusMint] : null;
  const jsym = '$' + (J?.symbol ?? 'JANUS');
  // All-coin totals in SOL: a stock coin counts at its stock's live price.
  const toSol = (c, raw) => (c.pair && c.pair !== 'SOL' ? (c.rate == null ? 0 : (Number(raw) / 10 ** c.decimals) * c.rate) : Number(raw) / 1e9);
  const sum = (k) => b.coins.reduce((t, c) => t + toSol(c, c[k]), 0);
  const pos = (x) => (BigInt(x) > 0n ? BigInt(x) : 0n);
  const burnedAll = (c) => BigInt(c.burned) + BigInt(c.teamBurned ?? 0); // buybacks plus, for $JANUS, the team's 1%
  const pct = (c) => (Number(c.supply) ? (Number(burnedAll(c)) / Number(c.supply)) * 100 : 0);

  const totals = h('div', { class: 'kv books-kv' },
    h('div', {}, h('b', { text: J ? tok(burnedAll(J)) : '0' }), h('span', { text: `${jsym} burned${J ? ` · ${pct(J).toFixed(2)}% of supply` : ''}${J && BigInt(J.teamBurned ?? 0) > 0n ? `, ${tok(J.teamBurned)} by the team` : ''}` })),
    h('div', {}, h('b', { text: fmtSol(Math.max(0, sum('spent'))) }), h('span', { text: 'SOL used on buybacks, all coins' })),
    h('div', {}, h('b', { text: fmtSol(sum('waiting')) }), h('span', { text: 'Waiting for the next run, all coins' })),
    h('div', {}, h('b', { text: fmtSol(b.wallets.pot?.sol ?? 0) }), h('span', { text: 'In the community pot' })));

  const W = [
    ['burn', 'Burn wallet', 'Gets 30% of every coin’s creator fee and $JANUS’s buyback share. Only ever buys and burns.'],
    ['rewards', '$JANUS rewards wallet', 'All of $JANUS’s creator fee, locked. Split daily: 40% to buyback and burn, 35% to the pot, 25% to the treasury.'],
    ['pot', 'Community pot', 'Weekly champion burns and launch rebates.'],
    ['treasury', 'Treasury', 'Janus’s 10% of every coin’s creator fee, plus $JANUS’s treasury share. Runs and grows Janus.'],
    ['holders', 'Holders wallet', 'Each coin’s holder share, paid out to its holders daily. Only ever pays holders, or swaps a stock coin’s part to SOL first.'],
    ['sideTreasury', 'Side Treasury wallet', 'The 30% of Side Treasury coins, kept in their stock. Only ever books, buys back and burns.'],
    ['team', 'Team wallet', 'Launched $JANUS and made the 1% team buy, then burns it in two tranches before the first buyback.'],
  ].filter(([k]) => b.wallets[k]);
  const coinRow = b.janusMint
    ? h('tr', {}, h('td', { text: jsym + ' coin' }),
      h('td', { class: 'wrap', text: cfg.net === 'devnet' ? 'On devnet, $DJANUS stands in for $JANUS. 1B supply; burns lower it.' : '1B supply at launch; burns lower it.' }),
      h('td', { class: 'mono' }, link('address', b.janusMint)), h('td', { class: 'n' }, h('a', { href: '/coin?mint=' + b.janusMint, text: 'Coin page →' })))
    : '';
  const wallets = h('div', { class: 'tscroll' }, h('table', { class: 'trades books-w' },
    h('thead', {}, h('tr', {}, ...['Wallet', 'What it is for', 'Address', 'Balance'].map((x, i) => h('th', { class: i === 3 ? 'n' : '', text: x })))),
    h('tbody', {}, ...W.map(([k, name, what]) => h('tr', {}, h('td', { text: name }), h('td', { class: 'wrap', text: what }),
      h('td', { class: 'mono' }, link('address', b.wallets[k].address)), h('td', { class: 'n', text: fmtSol(b.wallets[k].sol) }))), coinRow)));

  const label = { in: (e) => (e.from === 'rewards' ? 'From the rewards split' : 'Fees paid in'), buyback: () => 'Bought', burn: () => 'Burned', 'team-burn': () => 'Team burn',
    'pot-champion': () => 'Pot: champion buy', 'pot-champion-burn': () => 'Pot: champion burn', 'pot-rebate': () => 'Pot: launch rebate' };
  const potEv = (b.pot?.events ?? []).filter((e) => e.kind !== 'in').map((e) => ({ ...e, kind: 'pot-' + e.kind, c: { mint: e.mint, symbol: e.symbol } }));
  const events = b.coins.flatMap((c) => c.events.map((e) => ({ ...e, c }))).concat(potEv)
    .concat(b.rewards.split.map((x) => ({ kind: 'split', sig: x.sig, t: x.t, x })))
    .sort((a, z) => z.t - a.t).slice(0, 30);
  const when = (e) => h('td', { class: 'n' }, link('tx', e.sig, fmt.ago(e.t) + ' ↗'));
  const row = (e) => {
    if (e.kind === 'split') {
      const all = BigInt(e.x.buyback) + BigInt(e.x.pot) + BigInt(e.x.treasury);
      return h('tr', {}, h('td', { text: 'Rewards split' }), h('td', { text: jsym }),
        h('td', { class: 'n', title: `buyback ${sol(e.x.buyback)} · pot ${sol(e.x.pot)} · treasury ${sol(e.x.treasury)}`, text: sol(all) }),
        h('td', { class: 'n', text: `${sol(e.x.pot)} to the pot` }), when(e));
    }
    const burnt = e.kind === 'burn' || e.kind === 'team-burn' || e.kind === 'pot-champion-burn';
    const back = burnt && BigInt(e.sol) < 0n; // closing the emptied token account returns its rent
    return h('tr', {}, h('td', {}, h('span', { class: 'tside ' + (burnt ? 'sell' : 'buy'), text: label[e.kind](e) })),
      h('td', {}, e.c.mint ? h('a', { href: '/coin?mint=' + e.c.mint, text: '$' + (e.c.symbol ?? e.c.mint.slice(0, 4)) }) : e.to ? link('address', e.to, 'to ' + short(e.to)) : ''),
      h('td', { class: 'n', text: e.kind === 'team-burn' ? '' : back ? inPair(e.c, -BigInt(e.sol)) + ' back' : inPair(e.c, e.sol) }),
      h('td', { class: 'n', text: e.tokens ? tok(e.tokens) : '' }), when(e));
  };
  const activity = events.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['What', 'Coin', 'Amount', 'Tokens', 'When'].map((x, i) => h('th', { class: i >= 2 ? 'n' : '', text: x })))),
      h('tbody', {}, ...events.map(row))))
    : h('p', { class: 'note', text: 'Nothing yet. The first run comes once a coin is 24 hours past its first trade and has 0.01 SOL waiting.' });

  const shown = b.coins.filter((c) => BigInt(c.in) > 0n || burnedAll(c) > 0n);
  const waitMs = (c) => (c.mint === b.janusMint ? b.rules.janusStartAfterHours ?? 24 : b.rules.startAfterHours ?? 24) * 36e5;
  const next = (c) => (c.launchedAt && Date.now() - c.launchedAt < waitMs(c)
    ? `starts in ${Math.ceil((c.launchedAt + waitMs(c) - Date.now()) / 36e5)} h`
    : (c.pair && c.pair !== 'SOL' ? (c.rate != null && (Number(c.waiting) / 10 ** c.decimals) * c.rate >= 0.01) : BigInt(c.waiting) >= 10_000_000n) ? inPair(c, c.waiting) + ', next run' : inPair(c, c.waiting) + ' waiting');
  const perCoin = shown.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['Coin', 'In', 'Used', 'Burned', 'Of supply', 'Next'].map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
      h('tbody', {}, ...shown.map((c) => h('tr', {}, h('td', {}, h('a', { href: '/coin?mint=' + c.mint, text: '$' + c.symbol })),
        h('td', { class: 'n', text: inPair(c, c.in) }), h('td', { class: 'n', text: inPair(c, pos(c.spent)) }), h('td', { class: 'n', text: tok(burnedAll(c)) }),
        h('td', { class: 'n', text: pct(c).toFixed(2) + '%' }), h('td', { class: 'n', text: next(c) }))))))
    : h('p', { class: 'note', text: 'No fees have reached the burn wallet yet.' });

  const rules = h('ul', { class: 'plain' },
    h('li', {}, h('b', { text: 'Daily, at a random hour. ' }), 'The hour changes every day and isn’t announced, so nobody can trade ahead of it. Bigger amounts are split into up to three buys.'),
    h('li', {}, h('b', { text: '24 hours after the first trade. ' }), 'A coin’s first buyback waits a day, so launch snipers can’t time it. For $JANUS, the team burns its whole 1% launch buy in two tranches before then, from the team wallet, shown here as team burns.'),
    h('li', {}, h('b', { text: '0.01 SOL minimum. ' }), 'Smaller amounts roll over to the next day, so network fees don’t eat them.'),
    h('li', {}, h('b', { text: 'Stock-paired coins pay in their stock. ' }), 'A coin paired with a stock earns its fees in that stock, and its buyback spends that stock on the coin. Its 0.01 SOL minimum is counted at the stock’s live price.'),
    h('li', {}, h('b', { text: 'Each coin’s fees buy only that coin, ' }), 'and what is bought is burned on chain, so the supply goes down. SOL used includes network fees, and once, on the burn wallet’s very first buy, about 0.0007 SOL of rent for its trading record.'),
    h('li', {}, h('b', { text: 'Changes are posted first. ' }), 'The split and these rules change only after notice on this page and on X.'));

  // The community pot: this week's race, past weeks, and its rules.
  const P = b.pot ?? { weeks: [], rules: {}, now: null };
  const sideName = { bull: '▲ Bulls', bear: 'Bears ▼' };
  const left = (ms) => { const hrs = Math.max(1, Math.ceil(ms / 36e5)); return hrs <= 48 ? hrs + ' h' : Math.ceil(hrs / 24) + ' days'; };
  const coinLink = (mint, symbol) => (mint ? h('a', { href: '/coin?mint=' + mint, text: '$' + (symbol ?? mint.slice(0, 4)) }) : '');
  const race = P.now
    ? h('div', { class: 'kv books-kv' },
      h('div', {}, h('b', { text: fmtSol(P.now.bull) }), h('span', { text: '▲ Bulls traded this week' })),
      h('div', {}, h('b', { text: fmtSol(P.now.bear) }), h('span', { text: 'Bears ▼ traded this week' })),
      h('div', {}, h('b', { text: P.now.lead ? sideName[P.now.lead] + ' lead' : 'Level' }), h('span', { text: 'Within 1% counts as level' })),
      h('div', {}, h('b', {}, P.now.champion ? coinLink(P.now.champion.mint, P.now.champion.symbol) : document.createTextNode('None yet')), h('span', { text: `Champion if the week ended now · week ends in ${left(P.now.ends - Date.now())}` })))
    : h('p', { class: 'note', text: 'This week’s race could not be read right now.' });
  const potWeeks = P.weeks.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['Week of', 'Champion', 'SOL used', 'Burned', 'Rebates'].map((x, i) => h('th', { class: i >= 2 ? 'n' : '', text: x })))),
      h('tbody', {}, ...P.weeks.map((w) => h('tr', {}, h('td', { text: w.id }),
        h('td', {}, w.champion ? coinLink(w.champion.mint, w.champion.symbol) : 'Rolled over'),
        h('td', { class: 'n', text: w.champion ? sol(pos(w.champion.spent)) : '' }),
        h('td', { class: 'n', text: w.champion ? tok(w.champion.burned) : '' }),
        h('td', { class: 'n', text: w.rebates.length ? `${w.rebates.length} · ${sol(w.rebates.reduce((t, r) => t + BigInt(r.sol), 0n))}` : '' }))))))
    : h('p', { class: 'note', text: 'No weekly payouts yet. The first comes the Monday after the pot holds enough.' });
  const R = P.rules;
  const potRules = h('ul', { class: 'plain' },
    h('li', {}, h('b', { text: 'Weekly, Monday to Monday (UTC). ' }), `Once a week ends, the pot uses ${R.sharePct ?? 50}% of what it holds, at that day’s secret hour. The rest carries over.`),
    h('li', {}, h('b', { text: 'Champion burn. ' }), `The side that traded more SOL that week wins. The pot buys its top coin, the one with the most SOL traded, and burns it. With the sides level, or under ${R.championMinSol ?? 0.05} SOL left, it rolls over.`),
    h('li', {}, h('b', { text: 'Launch rebates. ' }), `Hold at least ${(R.holdMin ?? 100000).toLocaleString('en-US')} ${jsym} when the week is paid, and launch a coin that others trade at least ${R.rebateMinVolumeSol ?? 0.5} SOL of that week: the pot sends you ${R.rebateSol ?? 0.01} SOL back, your launch cost. Up to ${R.rebatesPerWallet ?? 3} coins a week; rebates take at most ${R.rebateMaxPct ?? 25}% of the week’s share, first launched first paid. They start once ${jsym} is live.`));

  // Holder rewards and Side Treasuries, per coin.
  const HL = b.holders ?? [], TR = b.treasuries ?? [], BR = b.bear?.coins ?? [], SH = b.bear?.short ?? null;
  const holderTable = HL.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['Coin', 'Share', 'In', 'Paid out', 'Payouts', 'Waiting'].map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
      h('tbody', {}, ...HL.map((c) => h('tr', {}, h('td', {}, coinLink(c.mint, c.symbol)), h('td', { class: 'n', text: c.holderPct + '% of fees' }),
        h('td', { class: 'n', text: sol(c.in) + (BigInt(c.stockWaiting) > 0n ? ` + ${inPair(c, c.stockWaiting)}` : '') }), h('td', { class: 'n', text: sol(c.paid) }),
        h('td', { class: 'n', text: c.payouts ? `${c.payouts} · ${c.recipients} wallets` : '' }), h('td', { class: 'n', text: sol(c.waiting) }))))))
    : h('p', { class: 'note', text: 'No coin shares its fees with holders yet. Creators choose it at launch.' });
  const usd = (micro) => '$' + (Number(micro) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const treasuryTable = TR.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['Coin', 'Holds', 'Cost', 'Spent on buybacks', 'Burned'].map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
      h('tbody', {}, ...TR.map((c) => h('tr', {}, h('td', {}, coinLink(c.mint, c.symbol)), h('td', { class: 'n', text: inPair(c, c.held) }),
        h('td', { class: 'n', text: BigInt(c.costMicroUsd) > 0n ? usd(c.costMicroUsd) : '' }), h('td', { class: 'n', text: BigInt(c.spent) > 0n ? inPair(c, c.spent) : '' }),
        h('td', { class: 'n', text: BigInt(c.burned) > 0n ? tok(c.burned) : '' }))))))
    : h('p', { class: 'note', text: 'No Side Treasury coins yet. A Bull coin paired with a stock can switch one on at launch.' });

  // Bear Side Treasuries: the shared SOL short, then each coin's part of it.
  const px = (m) => (m == null ? '' : '$' + (Number(m) / 1e6).toFixed(2));
  const shortLine = SH && BigInt(SH.nav) > 0n
    ? h('p', { class: 'note', text: `The SOL short: ${BigInt(SH.size) > 0n ? `${usd(SH.size)} short from ${px(SH.entry)} average entry, SOL now ${px(SH.solPrice)}` : 'closed'}. Treasury worth ${usd(SH.nav)}${BigInt(SH.idle) > 0n ? `, ${usd(SH.idle)} of it in USDC` : ''}.${SH.stop ? ` Standing stop at ${px(SH.stop)}.` : ''}${(b.bear?.stops ?? []).length ? ` Stopped out ${b.bear.stops.length} time${b.bear.stops.length > 1 ? 's' : ''}, last ${fmt.ago(b.bear.stops[0].t)}.` : ''}` })
    : '';
  const bearTable = BR.length
    ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
      h('thead', {}, h('tr', {}, ...['Coin', 'Fees in', 'Cost', 'Worth now', 'Gains taken', 'Burned'].map((x, i) => h('th', { class: i ? 'n' : '', text: x })))),
      h('tbody', {}, ...BR.map((c) => h('tr', {}, h('td', {}, coinLink(c.mint, c.symbol)), h('td', { class: 'n', text: BigInt(c.in) > 0n ? inPair(c, c.in) : '' }),
        h('td', { class: 'n', text: BigInt(c.cost) > 0n ? usd(c.cost) : '' }), h('td', { class: 'n', text: BigInt(c.units) > 0n ? usd(c.value) : '' }),
        h('td', { class: 'n', text: BigInt(c.taken) > 0n ? usd(c.taken) : '' }), h('td', { class: 'n', text: BigInt(c.burned) > 0n ? tok(c.burned) : '' }))))))
    : h('p', { class: 'note', text: 'No Bear Side Treasury coins yet. Any Bear coin can switch one on at launch.' });

  body.replaceChildren(totals,
    h('h3', { class: 'books-h', text: 'Wallets' }), wallets,
    h('h3', { class: 'books-h', text: 'Latest activity' }), activity,
    h('h3', { class: 'books-h', text: 'By coin' }), perCoin,
    h('h3', { class: 'books-h', text: 'Community pot · this week' }), race,
    h('h3', { class: 'books-h', text: 'Community pot · past weeks' }), potWeeks,
    h('h3', { class: 'books-h', text: 'The pot’s rules' }), potRules,
    ...(b.wallets.holders || HL.length ? [h('h3', { class: 'books-h', text: 'Holder rewards' }), holderTable,
      h('p', { class: 'note', text: 'A coin’s creator can give holders 10, 20 or 30% of their share at launch, locked like the rest of the split. Daily, at the run’s secret hour, each coin’s part is paid in SOL to the wallets holding it, pro rata to what they hold then. The creator, the coin’s curve and pool, and Janus’s wallets are left out. Parts under 0.001 SOL wait for a later day. A stock-paired coin’s part is swapped to SOL first.' })] : []),
    ...(b.wallets.sideTreasury || TR.length ? [h('h3', { class: 'books-h', text: 'Bull Side Treasuries' }), treasuryTable,
      h('p', { class: 'note', text: 'A Bull coin paired with a stock can send its 30% to a Side Treasury instead of daily buybacks. The treasury keeps the stock, and each day books what arrived at the live USD price, on chain. Once a coin’s shares are worth 10% more than they cost, and the gain is worth at least 0.05 SOL, the gain buys the coin and burns it. The cost stays invested. Tokenized stocks track the real share price but can drift from it, and the treasury can fall in value.' })] : []),
    ...(b.wallets.sideTreasury || BR.length ? [h('h3', { class: 'books-h', text: 'Bear Side Treasuries' }), shortLine, bearTable,
      h('p', { class: 'note', text: `A Bear coin can send its 30% to a Side Treasury instead of daily buybacks. Daily, what arrived is swapped to USDC and put into one SOL short on Jupiter Perps, held by the public treasury wallet and shared by every Bear treasury coin in proportion to what each put in. The short is kept at about 1x: never more short than the treasury is worth. A standing stop on chain closes it if SOL rises ${b.bear?.rules?.stopPct ?? 40}% above its average entry; it opens again the next day. Once a coin’s part is worth ${b.bear?.rules?.gainPct ?? 10}% more than it cost, and the gain is worth at least $${b.bear?.rules?.minGainUsd ?? 5}, the gain buys the coin and burns it. The cost stays in the short. Holding a short costs an hourly borrow fee, and when SOL rises the treasury loses value.` })] : []),
    h('h3', { class: 'books-h', text: 'The rules' }), rules,
    h('p', { class: 'note', style: 'margin-top:18px', text: `Read from Solana ${fmt.ago(b.at)}. Refreshes every minute.` }));
}

books().catch((e) => { console.error(e); body.replaceChildren(h('p', { class: 'note', text: 'The books could not be read right now. Reload to try again.' })); });
