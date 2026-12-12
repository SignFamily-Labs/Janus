// Explore on Solana: every Janus coin, split by side, sortable; and a second tab with the rest of Solana's market.
import { page } from './page.mjs';
import { fmt, h, $ } from '../../site/js/common.js';
import { solContext, janusCoins, founders, coinHref, solAvatar, fmtSol, fmtPct } from './board.mjs';
import { ticker } from './ticker.mjs';
import { market, tokAvatar, dexUrl, age, chg, usd } from './market.mjs';

page('/explore');
const st = { sort: 'mcap', coins: [], firsts: {} };

function tile(c) {
  return h('a', { class: 'tile ' + c.side, href: coinHref(c) },
    h('div', { class: 'tile-top' }, solAvatar(c, 48), h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name })),
      st.firsts[c.side]?.mint === c.mint ? h('span', { class: 'badge ' + c.side, text: 'Founder' }) : null, h('span', { class: 'pill', text: c.pair ?? 'SOL' })),
    h('div', { class: 'tile-fig' }, h('b', { text: fmtSol(c.mcap, c.pair) }), h('span', { text: c.graduated ? 'Graduated' : fmtPct(c.progress) + ' to graduation' })),
    h('div', { class: 'tile-meta' }, h('span', { text: fmtSol(c.raised, c.pair) + (c.pool ? ' in the pool' : ' in the curve') }), c.launchedAt ? h('span', { text: fmt.ago(c.launchedAt) }) : null));
}
function empty(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: '/launch?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }), h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: 'The first one takes the whole side.' }), h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}

function render() {
  for (const side of ['bull', 'bear']) {
    // Market cap and SOL in the curve rank in SOL, so coins on stock pairs sit among the rest at their live value.
    const key = { mcap: 'mcapSol', raised: 'raisedSol' }[st.sort] ?? st.sort;
    const list = st.coins.filter((c) => c.side === side).sort((a, b) => (b[key] ?? -1) - (a[key] ?? -1));
    $('#n-' + side).textContent = list.length + (list.length === 1 ? ' coin' : ' coins');
    $('#col-' + side).replaceChildren(...(list.length ? list.map(tile) : [empty(side)]));
  }
  const none = st.coins.filter((c) => !c.side).length;
  $('#count').textContent = `${st.coins.length} Janus ${st.coins.length === 1 ? 'coin' : 'coins'}`;
  $('#noside').textContent = none ? `${none} ${none === 1 ? 'coin has' : 'coins have'} no readable side and ${none === 1 ? 'is' : 'are'} left off the board.` : '';
}

// Bull vs Bear scoreboard: the last 24 hours of trading on each side, worked out on the server (cached a minute).
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmtSol(Math.abs(n));
const ROWS = [
  ['Net SOL in', (s) => s.netIn, signed, 'Bought minus sold'],
  ['Buys · sells', () => 0, (_, s) => `${s.buys} · ${s.sells}`, null], // no winner: more sells is not a win
  ['Traders', (s) => s.traders, (n) => String(n), 'Different wallets'],
  ['Market cap', (s) => s.mcap, (n) => fmtSol(n), 'All coins on the side'],
  ['Coins', (s) => s.coins, (_, s) => s.coins + (s.graduated ? ` · ${s.graduated} graduated` : ''), null],
];
function topCoin(side, t) {
  if (!t) return h('span', { class: 'muted', text: 'No trades yet' });
  return h('a', { class: 'score-top', href: '/coin?mint=' + t.mint }, solAvatar(t, 28), h('b', { text: '$' + t.symbol }), h('span', { text: fmtSol(t.volume) }));
}
function renderScore(d) {
  const { bull, bear } = d.sides, sum = bull.volume + bear.volume;
  const pb = sum > 0 ? Math.round((bull.volume / sum) * 100) : 50;
  $('#score-h').textContent = d.lead === 'bull' ? 'Bulls lead today' : d.lead === 'bear' ? 'Bears lead today' : sum > 0 ? 'Dead level' : 'Bull vs Bear';
  $('#score-h').className = d.lead ? d.lead + '-t' : '';
  $('#sc-vb').textContent = fmtSol(bull.volume).replace(' SOL', ''); $('#sc-vr').textContent = fmtSol(bear.volume).replace(' SOL', '');
  requestAnimationFrame(() => { $('#sc-bb').style.flexBasis = pb + '%'; $('#sc-br').style.flexBasis = 100 - pb + '%'; $('#sc-bm').style.left = pb + '%'; });
  const cell = (side, v, win, text, sub) => h('dd', { class: side + (win ? ' win' : '') }, text, sub ? h('small', { text: sub }) : null);
  const rows = ROWS.map(([label, val, show, hint]) => {
    const a = val(bull), b = val(bear);
    return [cell('bull', a, a > b, show(a, bull)), h('dt', {}, label, hint ? h('small', { text: hint }) : null), cell('bear', b, b > a, show(b, bear))];
  });
  rows.push([h('dd', { class: 'bull' }, topCoin('bull', bull.top)), h('dt', { text: 'Top coin today' }), h('dd', { class: 'bear' }, topCoin('bear', bear.top))]);
  $('#score-rows').replaceChildren(...rows.flat());
  $('#score-cap').textContent = sum > 0
    ? 'The lead goes to the side that traded more SOL in the last 24 hours, buys and sells together. Within 1% counts as level.'
    : 'No trades on either side in the last 24 hours. The next buy puts a side ahead.';
  $('#score-at').textContent = 'Updated ' + new Date(d.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  $('#score').hidden = false;
}
function loadScore(retry = true) {
  fetch('/api/sol/score').then((r) => (r.ok ? r.json() : Promise.reject(new Error('score ' + r.status)))).then(renderScore)
    .catch((e) => { console.warn(e.message); if (retry) setTimeout(() => loadScore(false), 3000); }); // the board works without it
}
loadScore();
setInterval(() => { if (!document.hidden) loadScore(); }, 60_000);

$('#sort').addEventListener('change', (e) => { st.sort = e.target.value; render(); });

// Solana markets tab.
const q = new URLSearchParams(location.search);
const LISTS = [
  { k: 'trending', l: 'Trending', src: 'Holders', note: 'Jupiter’s top trending coins over the last hour, stablecoins and stocks left out.' },
  { k: 'boosted', l: 'Hot on DexScreener', src: 'Boosts', note: 'The most boosted Solana coins on DexScreener. Boosts are paid promotion, not a signal of quality.' },
  { k: 'fresh', l: 'Just launched', src: 'Age · holders', note: 'The newest Solana coins with an image and a few holders, from across Solana. Most new coins go to zero.' },
  { k: 'stocks', l: 'xStocks', src: 'Ticker', note: 'Tokenized stocks on Solana, most traded first.' },
];
const mt = { tab: q.get('tab') === 'market' ? 'market' : 'janus', list: LISTS.some((x) => x.k === q.get('list')) ? q.get('list') : 'trending', data: null };
function srcCell(t) {
  if (mt.list === 'stocks') return t.symbol;
  if (mt.list === 'boosted') return t.boosts == null ? '–' : fmt.int(t.boosts);
  const holders = t.holders == null ? '–' : fmt.int(t.holders);
  return mt.list === 'fresh' && t.createdAt ? age(t.createdAt) + ' · ' + holders : holders;
}
function renderMarket() {
  const def = LISTS.find((x) => x.k === mt.list);
  $('#lists').replaceChildren(...LISTS.map((x) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(x.k === mt.list), text: x.l, onclick: () => { mt.list = x.k; sync(); renderMarket(); } })));
  $('#th-src').textContent = def.src;
  if (!mt.data) return;
  const rows = (mt.data[mt.list] ?? []).map((t) => h('tr', {},
    h('td', {}, h('div', { class: 'coincell' }, tokAvatar(t), h('div', {}, h('a', { href: mt.list === 'stocks' ? `https://jup.ag/tokens/${t.mint}` : dexUrl(t), target: '_blank', rel: 'noopener noreferrer nofollow' }, h('b', { text: t.symbol + ' ↗' })), h('small', { text: t.name })))),
    h('td', { text: srcCell(t) }), h('td', { class: 'n', text: usd(t.price) }), h('td', { class: 'n', text: usd(t.mcap) }), h('td', { class: 'n', text: usd(t.vol24h) }),
    h('td', { class: 'n' }, chg(t.change1h)), h('td', { class: 'n' }, chg(t.change24h))));
  $('#rows').replaceChildren(...(rows.length ? rows : [h('tr', {}, h('td', { colspan: '7', class: 'muted', text: 'Nothing to show right now. Back in a minute.' }))]));
  $('#mkt-note').textContent = def.note + ' Updated ' + new Date(mt.data.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + '.';
}
function sync() {
  const u = new URL(location.href);
  if (mt.tab === 'market') { u.searchParams.set('tab', 'market'); u.searchParams.set('list', mt.list); } else { u.searchParams.delete('tab'); u.searchParams.delete('list'); }
  history.replaceState(null, '', u);
}
function show(focus) {
  $('#view-janus').hidden = mt.tab !== 'janus'; $('#view-market').hidden = mt.tab !== 'market';
  $('#sort-l').hidden = $('#count').hidden = mt.tab !== 'janus';
  for (const t of ['janus', 'market']) { const b = $('#tab-' + t); b.setAttribute('aria-selected', String(mt.tab === t)); b.tabIndex = mt.tab === t ? 0 : -1; }
  if (focus) $('#tab-' + mt.tab).focus();
  sync();
  if (mt.tab === 'market' && !mt.data) market().then((d) => { mt.data = d; renderMarket(); }).catch((e) => { console.error(e); $('#rows').replaceChildren(h('tr', {}, h('td', { colspan: '7', class: 'muted', text: 'Market data is unavailable right now. Reload to try again.' }))); });
}
for (const t of ['janus', 'market']) { $('#tab-' + t).onclick = () => { mt.tab = t; show(); }; $('#view-' + t).setAttribute('role', 'tabpanel'); $('#view-' + t).setAttribute('aria-labelledby', 'tab-' + t); }
$('.tabs').addEventListener('keydown', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); mt.tab = e.key === 'Home' ? 'janus' : e.key === 'End' ? 'market' : mt.tab === 'janus' ? 'market' : 'janus'; show(true); } });
renderMarket(); show();
solContext().then(({ cfg }) => { if (cfg.net === 'devnet') $('#netflag').textContent = 'Explore · Solana devnet preview'; }).catch(() => {});
janusCoins().then((coins) => {
  st.coins = coins; st.firsts = founders(coins);
  market().then((m) => ticker($('#ticker-track'), coins, m.trending)).catch(() => ticker($('#ticker-track'), coins));
  render();
}).catch((e) => { console.error(e); $('#col-bull').replaceChildren(h('p', { class: 'muted', text: 'Live data is unavailable right now. Reload to try again.' })); });
