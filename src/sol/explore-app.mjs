// Explore on Solana: every Janus coin, split by side, sortable.
import { page } from './page.mjs';
import { fmt, h, $ } from '../../site/js/common.js';
import { solContext, janusCoins, founders, coinHref, solAvatar, fmtSol, fmtPct } from './board.mjs';
import { ticker } from './ticker.mjs';

page('/explore');
const st = { sort: 'mcap', coins: [], firsts: {} };

function tile(c) {
  return h('a', { class: 'tile ' + c.side, href: coinHref(c) },
    h('div', { class: 'tile-top' }, solAvatar(c, 48), h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name })),
      st.firsts[c.side]?.pool === c.pool ? h('span', { class: 'badge ' + c.side, text: 'Founder' }) : null, h('span', { class: 'pill', text: 'SOL' })),
    h('div', { class: 'tile-fig' }, h('b', { text: fmtSol(c.mcap) }), h('span', { text: c.graduated ? 'Graduated' : fmtPct(c.progress) + ' to graduation' })),
    h('div', { class: 'tile-meta' }, h('span', { text: fmtSol(c.raised) + ' in the curve' }), c.launchedAt ? h('span', { text: fmt.ago(c.launchedAt) }) : null));
}
function empty(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: '/launch?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }), h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: 'The first one takes the whole side.' }), h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}

function render() {
  for (const side of ['bull', 'bear']) {
    const list = st.coins.filter((c) => c.side === side).sort((a, b) => b[st.sort] - a[st.sort]);
    $('#n-' + side).textContent = list.length + (list.length === 1 ? ' coin' : ' coins');
    $('#col-' + side).replaceChildren(...(list.length ? list.map(tile) : [empty(side)]));
  }
  const none = st.coins.filter((c) => !c.side).length;
  $('#count').textContent = `${st.coins.length} Janus ${st.coins.length === 1 ? 'coin' : 'coins'}`;
  $('#noside').textContent = none ? `${none} ${none === 1 ? 'coin has' : 'coins have'} no readable side and ${none === 1 ? 'is' : 'are'} left off the board.` : '';
}

$('#sort').addEventListener('change', (e) => { st.sort = e.target.value; render(); });
solContext().then(({ cfg }) => { if (cfg.net === 'devnet') $('#netflag').textContent = 'Explore · Solana devnet preview'; }).catch(() => {});
janusCoins().then((coins) => {
  st.coins = coins; st.firsts = founders(coins);
  ticker($('#ticker-track'), coins);
  render();
}).catch((e) => { console.error(e); $('#col-bull').replaceChildren(h('p', { class: 'muted', text: 'Live data is unavailable right now. Reload to try again.' })); });
