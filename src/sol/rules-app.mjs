// Rules on Solana: the fee calculator, at the live fee rates of a brand-new coin.
import { mountChrome, h, $ } from '../../site/js/common.js';
import { computeFeesBps } from '@pump-fun/pump-sdk';
import { solHeader } from './header.mjs';
import { solWallet } from './wallet.mjs';
import { solContext, pumpGlobal } from './board.mjs';
import { curveStats } from './sol-lib.mjs';

mountChrome('/rules');
solHeader();
solWallet.restore();

const PARTS = [['Creator', 0.6, '#4f54e6'], ['Buyback and burn', 0.3, '#aeb0ee'], ['Janus', 0.1, '#0f137a']];
const sol = (n) => n.toLocaleString('en-US', n >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 3 }) + ' SOL';
const pct = (x) => +x.toFixed(3) + '%';
let rate = null; // { protocol, creator } in percent

function render() {
  const amt = Math.max(0, parseFloat($('#amt').value) || 0);
  if (!rate) { $('#out').replaceChildren(h('p', { class: 'note', text: 'Loading the live fee rates…' })); return; }
  const proto = (amt * rate.protocol) / 100, cre = (amt * rate.creator) / 100;
  const rows = [['Protocol', proto, '#cfc6a4'], ...PARTS.map(([n, s, c]) => [n, cre * s, c])];
  $('#out').replaceChildren(
    h('h3', { text: `On ${amt.toLocaleString('en-US', { maximumFractionDigits: 4 })} SOL traded on a new coin` }),
    h('div', { class: 'splitbar', style: 'height:14px' }, rows.map(([n, v, c]) => h('i', { style: `flex:${v || 1};background:${c}`, title: n }))),
    h('div', { class: 'legend' }, rows.map(([n, v, c]) => h('div', {}, h('span', { class: 'sw', style: `background:${c}` }), n, h('b', { text: amt ? sol(v) + ' · ' + pct((v / amt) * 100) : '0' })))),
    h('p', { class: 'note', style: 'margin-top:16px', text: `Total fee ${amt ? sol(proto + cre) : '0 SOL'} (${pct(rate.protocol + rate.creator)}). The creator fee (${pct(rate.creator)}) is paid out on chain by the locked split; Janus spends the buyback share on that coin and burns it.` }));
}

$('#amt').addEventListener('input', render);
render();
(async () => {
  const { sdk } = await solContext();
  const [global, feeConfig] = await Promise.all([pumpGlobal(), sdk.fetchFeeConfig().catch(() => null)]);
  const f = computeFeesBps({ global, feeConfig, mintSupply: global.tokenTotalSupply, virtualQuoteReserves: global.initialVirtualSolReserves, virtualTokenReserves: global.initialVirtualTokenReserves });
  rate = { protocol: Number(f.protocolFeeBps.toString()) / 100, creator: Number(f.creatorFeeBps.toString()) / 100 };
  const goal = curveStats({ virtualQuoteReserves: global.initialVirtualSolReserves, virtualTokenReserves: global.initialVirtualTokenReserves, realTokenReserves: global.initialRealTokenReserves, tokenTotalSupply: global.tokenTotalSupply }, global).goal;
  $('#r-proto').textContent = pct(rate.protocol);
  $('#r-creator').textContent = pct(rate.creator);
  $('#r-total').textContent = pct(rate.protocol + rate.creator);
  $('#r-grad').textContent = '≈ ' + (goal < 10 ? goal.toFixed(2) : Math.round(goal)) + ' SOL';
  render();
})().catch((e) => { console.error(e); $('#out').replaceChildren(h('p', { class: 'note', text: 'Could not load the live fee rates. Reload to try again.' })); });
