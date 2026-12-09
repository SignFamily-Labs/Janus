import { mountChrome, reveal, countUp, fmt, h, $, avatar, changeClass, get } from './common.js';
import { janusCoins, totals, balance, stockLane } from './data.js';
import { janusCoin } from './coin-mark.js';
import { ticker } from './ticker.js';

mountChrome('index.html');
reveal();
ticker($('#ticker-track'));

// The coin turns on its own; hovering a side turns that face to you.
const coin = janusCoin();
$('#coinstage').append(coin);
for (const a of document.querySelectorAll('.arena .side')) {
  a.addEventListener('pointerenter', () => { coin.spin(a.dataset.side); $('#arena').dataset.lean = a.dataset.side; });
  a.addEventListener('pointerleave', () => { coin.spin(null); delete $('#arena').dataset.lean; });
  a.addEventListener('focus', () => coin.spin(a.dataset.side));
  a.addEventListener('blur', () => coin.spin(null));
}
$('#arena').addEventListener('pointermove', (e) => { const r = e.currentTarget.getBoundingClientRect(); coin.tilt(((e.clientY - r.top) / r.height - 0.5) * -14); });

const n = (x) => fmt.int(Math.round(x));

function row(c) {
  return h('a', { class: 'row', href: 'coin.html?a=' + c.address },
    avatar(c),
    h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name + ' · ' + c.quote.symbol.replace('xyz:', '') })),
    h('div', { class: 'fig' }, fmt.usd(c.marketCapUsd), h('small', { class: changeClass(c.change24hPct), text: c.change24hPct == null ? 'no trades' : fmt.pct(c.change24hPct) })),
  );
}
function emptyCol(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: 'launch.html?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }),
    h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: bull ? 'The first Bull takes the whole side.' : 'The first Bear takes the whole side.' }),
    h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}

async function janus() {
  const coins = await janusCoins();
  const t = totals(coins);
  countUp($('#bull-vol'), t.bull.vol, fmt.usd); countUp($('#bear-vol'), t.bear.vol, fmt.usd);
  $('#bull-count').textContent = t.bull.count; $('#bear-count').textContent = t.bear.count;
  countUp($('#e-janus'), t.bull.count + t.bear.count, n);
  const b = balance(t), lone = (t.bull.count === 0) !== (t.bear.count === 0);
  const pb = lone ? (t.bull.count ? 100 : 0) : Math.round(b.share * 100);
  requestAnimationFrame(() => {
    $('#bar-b').style.flexBasis = pb + '%'; $('#bar-r').style.flexBasis = 100 - pb + '%'; $('#bar-m').style.left = pb + '%';
  });
  $('#share-bull').textContent = pb + '%'; $('#share-bear').textContent = 100 - pb + '%';
  $('#bar-caption').textContent = lone
    ? `Only the ${t.bull.count ? 'Bulls have' : 'Bears have'} shown up, so they hold the whole seam. One ${t.bull.count ? 'Bear' : 'Bull'} launch changes that.`
    : b.basis ? `Split by ${b.basis} across Janus coins. The knot moves as each side trades.` : 'Nothing has traded yet, so the knot sits in the middle.';
  for (const side of ['bull', 'bear']) {
    const list = coins.filter((c) => c.side === side);
    $('#' + side + '-n').textContent = list.length === 1 ? '1 coin' : list.length + ' coins';
    $('#list-' + side).replaceChildren(...(list.length ? list.slice(0, 5).map(row) : [emptyCol(side)]));
  }
}

async function elysium() {
  const s = await get('/api/stats');
  countUp($('#e-launches'), s.launched24h, n);
  countUp($('#e-vol'), s.volume24hUsd, fmt.usd);
  countUp($('#e-swaps'), s.swaps24h, n);
}

async function openGround() {
  const lane = await stockLane();
  const share = lane.montraVol ? (lane.vol / lane.montraVol) * 100 : 0;
  $('#open-ground').replaceChildren(h('div', { class: 'ground' },
    h('div', { class: 'ground-num' }, h('b', { text: String(lane.active) }), h('span', { text: 'of ' + fmt.int(lane.markets) })),
    h('div', {},
      h('p', { class: 'eyebrow', text: 'Open ground' }),
      h('h2', {}, 'Stock and 3x pairs are ', h('em', { text: 'wide open.' })),
      h('p', { class: 'lede', text: `Montra lists ${fmt.int(lane.markets)} coins paired to tokenized stocks and 3x long tokens. Only ${lane.active} traded in the last day, ${share.toFixed(1)}% of Elysium's ${fmt.usd(lane.montraVol)} in daily volume. That is the room Janus is built to fill.` }),
      h('a', { class: 'btn', href: 'explore.html?tab=lane', text: 'See the stock and 3x markets' }))));
}

janus().catch((e) => { console.error(e); $('#bar-caption').textContent = 'Live data is unavailable right now.'; });
elysium().catch((e) => { console.error(e); $('.live').remove(); });
openGround().catch((e) => { console.error(e); $('#open-ground').remove(); });
