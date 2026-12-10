// Rules on Solana: the fee calculator. Small on purpose: no web3, just the header and the math.
import { mountChrome, h, $ } from '../../site/js/common.js';
import { solHeader } from './header.mjs';
import { solWallet } from './wallet.mjs';

mountChrome('/rules');
solHeader();
solWallet.restore();

const METEORA_CUT = 0.2; // Meteora's protocol share of each trading fee (measured on devnet: 20.0%)
const PARTS = [['Creator', 0.6, '#4f54e6'], ['Buyback and burn', 0.3, '#aeb0ee'], ['Janus', 0.1, '#0f137a']];
const sol = (n) => n.toLocaleString('en-US', n >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 3 }) + ' SOL';
let feePct = 1;

function render() {
  const amt = Math.max(0, parseFloat($('#amt').value) || 0);
  const fee = (amt * feePct) / 100, rest = fee * (1 - METEORA_CUT);
  const rows = [['Meteora', fee * METEORA_CUT, '#cfc6a4'], ...PARTS.map(([n, s, c]) => [n, rest * s, c])];
  $('#out').replaceChildren(
    h('h3', { text: `On ${amt.toLocaleString('en-US', { maximumFractionDigits: 4 })} SOL traded at ${feePct}%` }),
    h('div', { class: 'splitbar', style: 'height:14px' }, rows.map(([n, v, c]) => h('i', { style: `flex:${v || 1};background:${c}`, title: n }))),
    h('div', { class: 'legend' }, rows.map(([n, v, c]) => h('div', {}, h('span', { class: 'sw', style: `background:${c}` }), n, h('b', { text: amt ? sol(v) + ' · ' + ((v / amt) * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + '%' : '0' })))),
    h('p', { class: 'note', style: 'margin-top:16px', text: `Total fee ${amt ? sol(fee) : '0 SOL'}. The creator’s and Janus’s shares are paid on chain; Janus spends the buyback share on that coin and burns it.` }));
}

$('#amt').addEventListener('input', render);
render();
fetch('/sol.json').then((r) => r.json()).then((c) => {
  if (c.feeBps) { feePct = c.feeBps / 100; render(); }
  $('#feeline').textContent = `Every trade on the bonding curve pays a ${feePct}% fee, included in the price you see before you sign.`;
}).catch(() => {});
