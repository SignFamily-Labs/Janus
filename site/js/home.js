import { mountChrome, reveal, countUp, fmt, h, $, avatar, sideBadge, changeClass } from './common.js';
import { janusCoins, totals, balance, stockLane } from './data.js';

mountChrome('index.html');
reveal();

// Coin flip follows the pointer across the face-off.
const faceoff = $('#faceoff'), disc = $('#disc');
faceoff.addEventListener('pointermove', (e) => {
  const r = faceoff.getBoundingClientRect();
  disc.style.setProperty('--ry', ((e.clientX - r.left) / r.width - 0.5) * -70 + 'deg');
});
faceoff.addEventListener('pointerleave', () => disc.style.setProperty('--ry', '0deg'));

function row(c) {
  return h('a', { class: 'row', href: 'coin.html?a=' + c.address },
    avatar(c),
    h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name + ' · ' + c.quote.symbol })),
    h('div', { class: 'fig' }, fmt.usd(c.marketCapUsd), h('small', { class: changeClass(c.change24hPct), text: fmt.pct(c.change24hPct) })),
  );
}
function emptyCol(side) {
  const bull = side === 'bull';
  return h('div', { class: 'empty' }, h('h3', { text: bull ? 'No Bulls yet' : 'No Bears yet' }), h('p', { text: bull ? 'Be the first to plant the flag.' : 'Be the first to take the other side.' }),
    h('a', { class: 'btn ' + side, href: 'launch.html?side=' + side, text: bull ? 'Launch a Bull' : 'Launch a Bear' }));
}

async function main() {
  try {
    const coins = await janusCoins();
    const t = totals(coins);
    countUp($('#bull-vol'), t.bull.vol, fmt.usd); countUp($('#bear-vol'), t.bear.vol, fmt.usd);
    $('#bull-count').textContent = t.bull.count; $('#bear-count').textContent = t.bear.count;
    const b = balance(t), pb = Math.round(b.share * 100);
    $('#bar-b').style.flexBasis = pb + '%'; $('#bar-r').style.flexBasis = (100 - pb) + '%'; $('#bar-m').style.left = pb + '%';
    $('#share-bull').textContent = pb + '%'; $('#share-bear').textContent = (100 - pb) + '%';
    $('#basis-note').textContent = b.basis ? `Balance by ${b.basis} across Janus coins.` : 'Nothing has traded yet, so the seam sits in the middle.';
    const lone = (t.bull.count === 0) !== (t.bear.count === 0);
    $('#bar-caption').textContent = lone ? `The ${t.bull.count ? 'Bears have' : 'Bulls have'} not shown up yet, so the other side holds the whole bar.` : b.basis ? 'The gold seam moves as each side trades.' : 'The first trades will move the seam.';
    const sum = (k) => t.bull[k] + t.bear[k];
    countUp($('#m-coins'), t.bull.count + t.bear.count, (n) => Math.round(n).toString());
    countUp($('#m-vol'), sum('vol'), fmt.usd);
    countUp($('#m-holders'), sum('holders'), (n) => fmt.int(Math.round(n)));
    countUp($('#m-mcap'), sum('mcap'), fmt.usd);
    for (const side of ['bull', 'bear']) {
      const list = coins.filter((c) => c.side === side).slice(0, 5);
      $('#list-' + side).replaceChildren(...(list.length ? list.map(row) : [emptyCol(side)]));
    }
  } catch (e) {
    console.error(e);
    $('#basis-note').textContent = 'Live data is unavailable right now.';
  }

  try {
    const lane = await stockLane();
    const share = lane.montraVol ? (lane.vol / lane.montraVol) * 100 : 0;
    $('#open-ground').replaceChildren(
      h('p', { class: 'eyebrow', text: 'Open ground' }),
      h('h2', {}, 'Stock and 3x pairs are ', h('em', { text: 'wide open' })),
      h('p', { class: 'lede', style: 'margin-top:14px', text: `Montra lists ${fmt.int(lane.markets)} markets paired to tokenized stocks and 3x long tokens. Only ${lane.active} traded in the last day, ${share.toFixed(1)}% of Elysium's ${fmt.usd(lane.montraVol)} daily volume. That is the room Janus is built to fill.` }),
      h('p', { style: 'margin:22px 0 0' }, h('a', { class: 'btn', href: 'explore.html?tab=lane', text: 'See the stock and 3x markets' })),
    );
  } catch (e) { console.error(e); $('#open-ground').remove(); }
}
main();
