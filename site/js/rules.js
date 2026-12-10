import { mountChrome, h, $, fmt } from './common.js';
const USD2 = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const USD0 = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 });
mountChrome('/rules');

// Montra's published tiers (docs, Fees): percent of volume. creator = creator side before / after the LP line.
const TIERS = { 1: { creator: [0.6, 0.5], lp: 0.1 }, 2: { creator: [1.6, 1.3], lp: 0.3 }, 3: { creator: [2.6, 2.1], lp: 0.5 }, 5: { creator: [4.6, 3.6], lp: 1 }, 10: { creator: [9.6, 8.6], lp: 1 } };
const SPLIT = [['Janus', 0.1, '#0f137a'], ['Creator', 0.6, '#4f54e6'], ['Holders', 0.3, '#aeb0ee']];
const st = { tier: 2, past: 0 };

function render() {
  const t = TIERS[st.tier], amt = Math.max(0, parseFloat($('#amt').value) || 0);
  const creator = t.creator[st.past], lp = st.past ? t.lp : 0;
  const rows = [['Protocol', 0.4, '#cfc6a4'], ...(lp ? [['Liquidity providers', lp, '#a39b7c']] : []), ...SPLIT.map(([n, s, c]) => [n + ' (' + s * 100 + '% of creator side)', creator * s, c])];
  const total = st.tier;
  const usd = (p) => USD2.format((amt * p) / 100);
  $('#out').replaceChildren(
    h('h3', { text: `On ${USD0.format(amt)} traded at ${st.tier}%` }),
    h('div', { class: 'splitbar', style: 'height:14px' }, rows.map(([n, p, c]) => h('i', { style: `flex:${p};background:${c}`, title: n }))),
    h('div', { class: 'legend' }, rows.map(([n, p, c]) => h('div', {}, h('span', { class: 'sw', style: `background:${c}` }), n, h('b', { text: usd(p) + ' · ' + fmt.share(p, 2) })))),
    h('p', { class: 'note', style: 'margin-top:16px', text: `The ${total}% fee is shown as the headline rate. Past the LP line the pool also pays liquidity providers, so the creator side is a little smaller. Figures are the protocol's published splits, rounded.` }),
  );
}
const tiers = $('#tiers'), phase = $('#phase');
const paint = () => {
  tiers.replaceChildren(...Object.keys(TIERS).map((k) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.tier === +k), text: k + '%', onclick: () => { st.tier = +k; paint(); render(); } })));
  phase.replaceChildren(...[['Before the LP line', 0], ['Past the LP line', 1]].map(([l, v]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.past === v), text: l, onclick: () => { st.past = v; paint(); render(); } })));
};
$('#amt').addEventListener('input', render);
paint(); render();
