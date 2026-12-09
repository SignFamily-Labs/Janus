import { mountChrome, h, $ } from './common.js';
mountChrome('rules.html');

// Montra's published tiers (docs, Fees): percent of volume. creator = creator side before / after the LP line.
const TIERS = { 1: { creator: [0.6, 0.5], lp: 0.1 }, 2: { creator: [1.6, 1.3], lp: 0.3 }, 3: { creator: [2.6, 2.1], lp: 0.5 }, 5: { creator: [4.6, 3.6], lp: 1 }, 10: { creator: [9.6, 8.6], lp: 1 } };
const SPLIT = [['Janus', 0.1, '#c9a961'], ['Creator', 0.6, '#ece5d6'], ['Holders', 0.3, '#7d9bb5']];
const st = { tier: 2, past: 0 };

function render() {
  const t = TIERS[st.tier], amt = Math.max(0, parseFloat($('#amt').value) || 0);
  const creator = t.creator[st.past], lp = st.past ? t.lp : 0;
  const rows = [['Montra protocol', 0.4, '#8c877c'], ...(lp ? [['Liquidity providers', lp, '#5b5a56']] : []), ...SPLIT.map(([n, s, c]) => [n + ' (' + s * 100 + '% of creator side)', creator * s, c])];
  const total = st.tier;
  const usd = (p) => '$' + ((amt * p) / 100).toFixed(2);
  $('#out').replaceChildren(
    h('h3', { text: `On ${'$' + amt.toLocaleString('en-US')} traded at ${st.tier}%` }),
    h('div', { class: 'splitbar', style: 'height:14px' }, rows.map(([n, p, c]) => h('i', { style: `flex:${p};background:${c}`, title: n }))),
    h('div', { class: 'legend' }, rows.map(([n, p, c]) => h('div', {}, h('span', { class: 'sw', style: `background:${c}` }), n, h('b', { text: usd(p) + ' · ' + p.toFixed(2) + '%' })))),
    h('p', { class: 'note', style: 'margin-top:16px', text: `The ${total}% fee is shown as the headline rate. Past the LP line the pool also pays liquidity providers, so the creator side is a little smaller. Figures are Montra's published splits, rounded.` }),
  );
}
const tiers = $('#tiers'), phase = $('#phase');
const paint = () => {
  tiers.replaceChildren(...Object.keys(TIERS).map((k) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.tier === +k), text: k + '%', onclick: () => { st.tier = +k; paint(); render(); } })));
  phase.replaceChildren(...[['Before the LP line', 0], ['Past the LP line', 1]].map(([l, v]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(st.past === v), text: l, onclick: () => { st.past = v; paint(); render(); } })));
};
$('#amt').addEventListener('input', render);
paint(); render();
