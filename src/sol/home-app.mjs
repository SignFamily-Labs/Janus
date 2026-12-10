// Home page on Solana: Solana right now (live market), the founders, the Bulls vs Bears balance, both columns,
// closest to graduation, search, and the stocks a coin can pair with.
import { page } from './page.mjs';
import { reveal, countUp, fmt, h, $, $$, markSVG } from '../../site/js/common.js';
import { scene } from '../../site/js/engrave.js';
import { isPubkey } from './sol-lib.mjs';
import { solContext, janusCoins, founders, sideTotals, coinHref, solAvatar, sideBadge, fmtSol, fmtPct } from './board.mjs';
import { ticker } from './ticker.mjs';
import { market, mktRow, tokAvatar, padName, dexName, age, chg, usd } from './market.mjs';

page('/');
reveal();
scene($('#hero'), 'pair');
scene($('#band'), 'center');
scene($('#panel'), 'strip');
$('#glyph').append(markSVG());
const today = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());

solContext().then(({ cfg }) => {
  const devnet = cfg.net === 'devnet';
  if (devnet) $('#netflag').replaceChildren(h('i', { text: '▲' }), 'Solana devnet preview');
  $('#board-sub').textContent = (devnet ? 'Live from Solana devnet · ' : 'Live from Solana · ') + today;
  $('#stock-note').textContent = devnet ? 'Stock pairs open with the mainnet launch. This devnet preview pairs with SOL only.' : '';
}).catch(console.error);

const row = (c) => h('a', { class: 'row', href: coinHref(c) },
  solAvatar(c),
  h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name + ' · SOL' })),
  h('div', { class: 'fig' }, fmtSol(c.mcap), h('small', { text: fmtPct(c.progress) + ' to graduation' })));

function emptyCol(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: '/launch?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }),
    h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: 'The first one takes the whole side.' }),
    h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}

function founderCard(side, c) {
  const bull = side === 'bull', title = bull ? 'Founder of the Bulls' : 'Founder of the Bears';
  if (!c) return h('a', { class: 'founder empty ' + side, href: '/launch?side=' + side },
    h('span', { class: 'badge ' + side, text: (bull ? '▲ ' : '▼ ') + title }),
    h('b', { text: bull ? 'The Bulls’ seat is empty.' : 'The Bears’ seat is empty.' }),
    h('span', { text: `The first ${bull ? 'Bull' : 'Bear'} launched on Janus is pinned here as its founder, for good.` }),
    h('span', { class: 'go', text: 'Claim the seat →' }));
  return h('a', { class: 'founder ' + side, href: coinHref(c) },
    sideBadge(side, title),
    h('div', { class: 'founder-coin' }, solAvatar(c, 56), h('div', {}, h('b', { text: '$' + c.symbol }), h('span', { text: c.name + (c.launchedAt ? ' · launched ' + fmt.ago(c.launchedAt) : '') }))),
    h('span', { class: 'go', text: 'Open coin →' }));
}

const empty = (text) => h('p', { class: 'muted fs-14 pad', text });

async function solanaNow() {
  const m = await market();
  if (m.sol) { $('#m-sol').textContent = usd(m.sol.price); $('#m-sol-c').replaceChildren(chg(m.sol.change24h, ' today')); }
  $('#m-dex').textContent = usd(m.chain?.dexVol24h); $('#m-dex-c').replaceChildren(chg(m.chain?.dexChange1d, ' vs yesterday'));
  const pads = m.launchpads ?? [], padSum = pads.reduce((n, p) => n + (p.vol24h ?? 0), 0);
  $('#m-pads').textContent = padSum ? usd(padSum) : '–';
  $('#m-pads-c').textContent = pads[0] && padSum ? `${pads[0].name} ${Math.round((pads[0].vol24h / padSum) * 100)}% of it` : '';
  $('#m-tvl').textContent = usd(m.chain?.tvl);
  $('#mkt-sub').textContent = 'Live market data · updated ' + new Date(m.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  $('#m-trend').replaceChildren(...(m.trending.length ? m.trending.slice(0, 8).map((t, i) => mktRow(t, i, t.name + (padName(t.launchpad) ? ' · ' + padName(t.launchpad) : ''))) : [empty('Trending data is busy. Back in a minute.')]));
  $('#m-boost').replaceChildren(...(m.boosted.length ? m.boosted.slice(0, 8).map((t, i) => mktRow(t, i, t.name + ' · ' + dexName(t.dex))) : [empty('DexScreener is busy. Back in a minute.')]));
  $('#m-fresh').replaceChildren(...(m.fresh.length ? m.fresh.slice(0, 8).map((t, i) => mktRow({ ...t, change24h: null, change1h: null }, i, `${age(t.createdAt)} ago · ${padName(t.launchpad) ?? 'direct'} · ${fmt.int(t.holders)} holders`)) : [empty('No fresh launches to show right now.')]));

  const top = pads[0]?.vol24h || 1;
  $('#m-padlist').replaceChildren(...pads.map((p) => h('div', { class: 'padrow' },
    p.logo ? h('img', { src: p.logo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span'),
    h('b', { text: p.name }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.max(0.5, (p.vol24h / top) * 100)}%` })),
    h('span', { class: 'v', text: usd(p.vol24h) }), h('span', { class: 'c' }, chg(p.change1d)))));
  if (!pads.length) $('#pads-cell').remove();

  $('#stock-n').textContent = m.stockCount ?? 392;
  $('#stocks').replaceChildren(...m.stocks.slice(0, 12).map((t) => h('a', { class: 'stk', href: `https://jup.ag/tokens/${t.mint}`, target: '_blank', rel: 'noopener noreferrer', title: `${t.name} (${t.symbol}) on Jupiter` },
    tokAvatar(t), h('b', { text: t.name }), h('span', { class: 'p', text: usd(t.price) }),
    h('small', { text: t.symbol + ' · ' + usd(t.vol24h) + ' traded' }), h('span', { class: 'c' }, chg(t.change24h)))));
  return m;
}

async function board(mkt) {
  const coins = await janusCoins();
  ticker($('#ticker-track'), coins, (await mkt.catch(() => null))?.trending ?? []);
  const t = sideTotals(coins), total = coins.length;
  countUp($('#s-coins'), total, (n) => fmt.int(Math.round(n)));
  countUp($('#s-raised'), t.bull.raised + t.bear.raised + coins.filter((c) => !c.side).reduce((n, c) => n + c.raised, 0), (n) => fmtSol(n).replace(' SOL', ''));
  countUp($('#s-bull'), t.bull.count, (n) => fmt.int(Math.round(n)));
  countUp($('#s-bear'), t.bear.count, (n) => fmt.int(Math.round(n)));
  $('#board-sub').textContent += ` · ${total} Janus ${total === 1 ? 'coin' : 'coins'}`;

  const f = founders(coins);
  $('#founders').replaceChildren(...['bull', 'bear'].map((side) => founderCard(side, f[side])));

  // The seam: split by SOL in each side's curves, else by number of coins.
  $('#tug-cell').hidden = !(t.bull.count && t.bear.count);
  const lone = (t.bull.count === 0) !== (t.bear.count === 0);
  const sum = t.bull.raised + t.bear.raised, basis = sum > 0 ? 'SOL in each side’s bonding curves' : 'number of coins';
  const share = sum > 0 ? t.bull.raised / sum : t.bull.count / Math.max(1, t.bull.count + t.bear.count);
  const pb = lone ? (t.bull.count ? 100 : 0) : Math.round(share * 100);
  requestAnimationFrame(() => { $('#bar-b').style.flexBasis = pb + '%'; $('#bar-r').style.flexBasis = 100 - pb + '%'; $('#bar-m').style.left = pb + '%'; });
  $('#share-bull').textContent = pb + '%'; $('#share-bear').textContent = 100 - pb + '%';
  $('#bar-caption').textContent = lone
    ? `Only the ${t.bull.count ? 'Bulls have' : 'Bears have'} shown up, so they hold the whole seam. One ${t.bull.count ? 'Bear' : 'Bull'} launch changes that.`
    : `Split by ${basis}. The knot moves as each side trades.`;

  for (const side of ['bull', 'bear']) {
    const list = coins.filter((c) => c.side === side).sort((a, b) => b.mcap - a.mcap);
    $('#' + side + '-n').textContent = list.length === 1 ? '1 coin' : list.length + ' coins';
    $('#list-' + side).replaceChildren(...(list.length ? list.slice(0, 5).map(row) : [emptyCol(side)]));
  }

  const near = coins.filter((c) => !c.graduated && c.side).sort((a, b) => b.progress - a.progress).slice(0, 8);
  $('#list-grad').replaceChildren(...(near.length ? near.map((c, i) => h('a', { class: 'row mrow', href: coinHref(c) },
    h('span', { class: 'rank', text: String(i + 1).padStart(2, '0') }), solAvatar(c),
    h('div', { class: 'nm' }, h('b', {}, c.symbol, ' ', h('span', { class: 'mini ' + c.side, text: c.side === 'bull' ? '▲ Bull' : '▼ Bear' })), h('small', { text: c.name })),
    h('div', { class: 'fig' }, fmtPct(c.progress), h('small', { class: 'vol', text: fmtSol(c.raised) + ' of ' + fmtSol(c.goal) }))))
    : [h('p', { class: 'muted fs-14', style: 'padding:14px 2px', text: 'No coins on a curve yet.' })]));
  finder(coins);
}

// Search Janus coins by name or symbol, or paste a token or pool address.
function finder(coins) {
  const input = $('#find'), list = $('#find-list');
  let items = [], active = -1;
  const open = (on) => { list.hidden = !on; input.setAttribute('aria-expanded', String(on)); };
  const say = (text) => { items = []; active = -1; list.replaceChildren(h('p', { class: 'find-note', text })); open(true); };
  const mark = () => items.forEach((el, i) => { el.classList.toggle('on', i === active); el.setAttribute('aria-selected', String(i === active)); });
  function run() {
    const q = input.value.trim(), ql = q.toLowerCase().replace(/^\$/, '');
    if (q.length < 2) { open(false); return; }
    const hits = isPubkey(q) ? coins.filter((c) => c.mint === q || c.pool === q)
      : coins.filter((c) => c.name.toLowerCase().includes(ql) || c.symbol.toLowerCase().includes(ql)).slice(0, 6);
    if (!hits.length) { say(isPubkey(q) ? 'No Janus coin at that address.' : 'No Janus coins match “' + q + '”.'); return; }
    items = hits.map((c) => h('a', { class: 'find-row', href: coinHref(c), role: 'option' }, solAvatar(c),
      h('div', { class: 'nm' }, h('b', {}, c.symbol, c.side ? ' ' : '', c.side ? h('span', { class: 'mini ' + c.side, text: c.side === 'bull' ? '▲ Bull' : '▼ Bear' }) : ''), h('small', { text: c.name + ' · SOL' })),
      h('div', { class: 'fig' }, fmtSol(c.mcap), h('small', { text: fmtPct(c.progress) + ' to graduation' }))));
    active = 0; list.replaceChildren(...items); mark(); open(true);
  }
  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2) run(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { open(false); return; }
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(); items[active].scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter' && active >= 0) { e.preventDefault(); location.href = items[active].href; }
  });
  document.addEventListener('pointerdown', (e) => { if (!$('#finder').contains(e.target)) open(false); });
}

// Both / Bulls / Bears filter.
for (const b of $$('.seg button')) b.addEventListener('click', () => {
  for (const x of $$('.seg button')) x.classList.toggle('on', x === b);
  const show = b.dataset.show;
  for (const c of $$('#board [data-col]')) c.hidden = show !== 'both' && c.dataset.col !== show;
  $('#board').style.gridTemplateColumns = show === 'both' ? '' : '1fr';
});

const mkt = solanaNow().catch((e) => {
  console.error(e);
  $('#mkt-sec').remove();
  $('#stocks').remove();
  return null;
});

board(mkt).catch((e) => {
  console.error(e);
  $('#founders').replaceChildren(h('p', { class: 'note', text: 'Live data is unavailable right now. Reload to try again.' }));
  $('#grad-cell').remove(); $('.stats4').remove();
});
