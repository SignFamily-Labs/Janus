import { mountChrome, fmt, h, $, avatar, changeClass, MONTRA } from './common.js';
import { janusCoins, stockLane, quoteName, founders } from './data.js';
import { ticker } from './ticker.js';

mountChrome('/explore');
ticker($('#ticker-track'));

let firsts = {};
const st = { tab: new URLSearchParams(location.search).get('tab') === 'lane' ? 'lane' : 'janus', sort: 'volume24hUsd', pair: 'all', coins: [], lane: null };
const route = (k) => h('span', { class: 'pill ' + (k === 'holders' ? 'gold' : ''), text: { holders: 'Holders', creator: 'Creator', wallet: 'A wallet', splitter: 'Split' }[k] ?? 'n/a' });

function jrow(c) {
  const ch = c.change24hPct;
  return h('a', { class: 'tile ' + c.side, href: '/coin?a=' + c.address },
    h('div', { class: 'tile-top' }, avatar(c, 48), h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name })), firsts[c.side]?.address === c.address ? h('span', { class: 'badge ' + c.side, text: 'Founder' }) : null, h('span', { class: 'pill', text: quoteName(c.quote.symbol) })),
    h('div', { class: 'tile-fig' }, h('b', { text: fmt.usd(c.marketCapUsd) }), h('span', { class: changeClass(ch), text: ch == null ? 'No trades yet' : fmt.pct(ch) + ' 24h' })),
    h('div', { class: 'tile-meta' }, h('span', { text: fmt.usd(c.volume24hUsd) + ' vol' }), h('span', { text: fmt.int(c.holders) + ' holders' }), h('span', { text: fmt.ago(c.launchedAt) })),
  );
}
function empty(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: '/launch?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }), h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: 'The first one takes the whole side.' }), h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}
const keyOf = (c) => c[st.sort] ?? 0;

function renderJanus() {
  for (const side of ['bull', 'bear']) {
    const list = st.coins.filter((c) => c.side === side).sort((a, b) => keyOf(b) - keyOf(a));
    $('#n-' + side).textContent = list.length + (list.length === 1 ? ' coin' : ' coins');
    $('#col-' + side).replaceChildren(...(list.length ? list.map(jrow) : [empty(side)]));
  }
}

function renderChips() {
  const box = $('#chips'); box.replaceChildren();
  for (const c of [{ s: 'all', l: 'All stock and 3x' }, ...st.lane.quotes.map((q) => ({ s: q.symbol, l: quoteName(q.symbol) }))]) {
    box.append(h('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.pair === c.s), text: c.l, onclick: () => { st.pair = c.s; renderChips(); renderLane(); } }));
  }
}
function renderLane() {
  const pool = st.pair === 'all' ? st.lane.quotes.flatMap((q) => q.tokens) : st.lane.quotes.find((q) => q.symbol === st.pair)?.tokens ?? [];
  const rows = [...pool].sort((a, b) => keyOf(b) - keyOf(a)).slice(0, 50).map((t) => h('tr', {},
    h('td', {}, h('div', { class: 'coincell' }, avatar(t), h('div', {}, h('a', { href: '/coin?a=' + t.address }, h('b', { text: t.symbol })), h('small', { text: t.name })))),
    h('td', { text: quoteName(t.quote.symbol) }),
    h('td', { class: 'n', text: fmt.usd(t.marketCapUsd) }), h('td', { class: 'n', text: fmt.usd(t.volume24hUsd) }),
    h('td', { class: 'n ' + changeClass(t.change24hPct), text: fmt.pct(t.change24hPct) }), h('td', { class: 'n', text: fmt.int(t.holders) }), h('td', {}, route(t.recipientKind))));
  $('#rows').replaceChildren(...(rows.length ? rows : [h('tr', {}, h('td', { colspan: '7', class: 'muted', text: 'No markets found.' }))]));
  $('#lane-note').textContent = `Live from Elysium. ${st.lane.active} of ${fmt.int(st.lane.markets)} stock and 3x markets traded in the last day.`;
}

function show() {
  $('#view-janus').hidden = st.tab !== 'janus'; $('#view-lane').hidden = st.tab !== 'lane';
  for (const [id, t] of [['#tab-janus', 'janus'], ['#tab-lane', 'lane']]) { const b = $(id); b.setAttribute('aria-selected', String(st.tab === t)); b.tabIndex = st.tab === t ? 0 : -1; }
  const u = new URL(location.href); if (st.tab === 'lane') u.searchParams.set('tab', 'lane'); else u.searchParams.delete('tab'); history.replaceState(null, '', u);
}
const pick = (t, focus) => { st.tab = t; show(); if (focus) $(t === 'janus' ? '#tab-janus' : '#tab-lane').focus(); };
$('#tab-janus').onclick = () => pick('janus');
$('#tab-lane').onclick = () => pick('lane');
$('.tabs').addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); pick(e.key === 'Home' ? 'janus' : e.key === 'End' ? 'lane' : st.tab === 'janus' ? 'lane' : 'janus', true); }
});
for (const [p, t] of [['#view-janus', '#tab-janus'], ['#view-lane', '#tab-lane']]) { $(p).setAttribute('role', 'tabpanel'); $(p).setAttribute('aria-labelledby', t.slice(1)); }
$('#sort').onchange = (e) => { st.sort = e.target.value; renderJanus(); if (st.lane) renderLane(); };
show();

janusCoins().then((c) => { st.coins = c; firsts = founders(c); renderJanus(); }).catch((e) => { console.error(e); $('#col-bull').replaceChildren(h('p', { class: 'muted', text: 'Live data is unavailable right now.' })); });
stockLane().then((l) => { st.lane = l; renderChips(); renderLane(); }).catch(console.error);
