import { mountChrome, reveal, countUp, fmt, h, $, $$, avatar, changeClass, get, markSVG } from './common.js';
import { janusCoins, totals, balance, stockLane, quoteName, founders } from './data.js';
import { ticker } from './ticker.js';
import { scene } from './engrave.js';

mountChrome('index.html');
reveal();
scene($('#hero'), 'pair');
scene($('#band'), 'center');
scene($('#panel'), 'strip');
ticker($('#ticker-track'));
$('#glyph').append(markSVG());
$('#panel-logo').append(markSVG());
$('#board-sub').textContent = 'Live from Elysium · ' + new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

// Paste an address to jump to a coin.
$('#find').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const v = e.target.value.trim().toLowerCase();
  location.href = /^0x[0-9a-f]{40}$/.test(v) ? 'coin.html?a=' + v : 'explore.html';
});

// Both / Bulls / Bears filter.
for (const b of $$('.seg button')) b.addEventListener('click', () => {
  for (const x of $$('.seg button')) x.classList.toggle('on', x === b);
  const show = b.dataset.show;
  for (const c of $$('#board [data-col]')) c.hidden = show !== 'both' && c.dataset.col !== show;
  $('#board').style.gridTemplateColumns = show === 'both' ? '' : '1fr';
});

const n = (x) => fmt.int(Math.round(x));

function row(c) {
  return h('a', { class: 'row', href: 'coin.html?a=' + c.address },
    avatar(c),
    h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name + ' · ' + quoteName(c.quote.symbol) })),
    h('div', { class: 'fig' }, fmt.usd(c.marketCapUsd), h('small', { class: changeClass(c.change24hPct), text: c.change24hPct == null ? 'no trades' : fmt.pct(c.change24hPct) })),
  );
}
function emptyCol(side) {
  const bull = side === 'bull';
  return h('a', { class: 'claim ' + side, href: 'launch.html?side=' + side },
    h('span', { class: 'claim-k', text: 'Unclaimed' }),
    h('b', { text: bull ? 'No Bull has launched yet.' : 'No Bear has launched yet.' }),
    h('span', { text: 'The first one takes the whole side.' }),
    h('span', { class: 'go', text: (bull ? 'Launch the first Bull' : 'Launch the first Bear') + ' →' }));
}

async function janus() {
  const coins = await janusCoins();
  const t = totals(coins);
  const total = t.bull.count + t.bear.count;
  $('#board-sub').textContent += ` · ${total} Janus ${total === 1 ? 'coin' : 'coins'}`;
  const f = founders(coins);
  $('#founders').replaceChildren(...['bull', 'bear'].map((side) => founderCard(side, f[side])));
  $('#tug-cell').hidden = !(t.bull.count && t.bear.count);
  const b = balance(t), lone = (t.bull.count === 0) !== (t.bear.count === 0);
  const pb = lone ? (t.bull.count ? 100 : 0) : Math.round(b.share * 100);
  requestAnimationFrame(() => { $('#bar-b').style.flexBasis = pb + '%'; $('#bar-r').style.flexBasis = 100 - pb + '%'; $('#bar-m').style.left = pb + '%'; });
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

function founderCard(side, c) {
  const bull = side === 'bull', title = bull ? 'Founder of the Bulls' : 'Founder of the Bears';
  if (!c) return h('a', { class: 'founder empty ' + side, href: 'launch.html?side=' + side },
    h('span', { class: 'badge ' + side, text: (bull ? '▲ ' : '▼ ') + title }),
    h('b', { text: bull ? 'The Bulls’ seat is empty.' : 'The Bears’ seat is empty.' }),
    h('span', { text: `The first ${bull ? 'Bull' : 'Bear'} launched on Janus is pinned here as its founder, for good.` }),
    h('span', { class: 'go', text: 'Claim the seat →' }));
  return h('a', { class: 'founder ' + side, href: 'coin.html?a=' + c.address },
    h('span', { class: 'badge ' + side, text: (bull ? '▲ ' : '▼ ') + title }),
    h('div', { class: 'founder-coin' }, avatar(c, 56), h('div', {}, h('b', { text: '$' + c.symbol }), h('span', { text: c.name + ' · launched ' + fmt.ago(c.launchedAt) }))),
    h('span', { class: 'go', text: 'Open coin →' }));
}

async function elysium() {
  const s = await get('/api/stats');
  countUp($('#e-launches'), s.launched24h, n);
  countUp($('#e-vol'), s.volume24hUsd, fmt.usd);
  countUp($('#e-swaps'), s.swaps24h, n);
  countUp($('#e-fees'), s.fees24hUsd, fmt.usd);
}

async function openGround() {
  const lane = await stockLane();
  const share = lane.montraVol ? (lane.vol / lane.montraVol) * 100 : 0;
  $('#open-ground').replaceChildren(h('div', { class: 'ground' },
    h('div', { class: 'ground-num' }, h('b', { text: String(lane.active) }), h('span', { text: 'of ' + fmt.int(lane.markets) + ' traded today' })),
    h('div', {},
      h('p', { class: 'eyebrow', text: 'Open ground' }),
      h('h2', {}, 'Stock and 3x pairs are ', h('em', { text: 'wide open.' })),
      h('p', { class: 'lede', text: `Montra lists ${fmt.int(lane.markets)} coins paired to tokenized stocks and 3x long tokens. Only ${lane.active} traded in the last day, ${share.toFixed(1)}% of Elysium's ${fmt.usd(lane.montraVol)} in daily volume. That is the room Janus is built to fill.` }),
      h('a', { class: 'btn', href: 'explore.html?tab=lane' }, h('span', { text: 'See the stock and 3x markets' }), h('i', { class: 'arr', text: '→' })))));
}

// Montra's most traded coins. They were not launched on Janus, so they carry no side.
async function montra() {
  const [top, mine] = await Promise.all([get('/api/tokens?sort=volume&limit=16'), janusCoins().catch(() => [])]);
  const ours = new Set(mine.map((c) => c.address));
  const list = (top.tokens ?? []).filter((t) => !ours.has(t.address) && (t.volume24hUsd ?? 0) > 0).slice(0, 8);
  if (!list.length) throw new Error('no Montra coins');
  $('#list-montra').replaceChildren(...list.map((c, i) => h('a', { class: 'row mrow', href: 'coin.html?a=' + c.address },
    h('span', { class: 'rank', text: String(i + 1).padStart(2, '0') }),
    avatar(c),
    h('div', { class: 'nm' }, h('b', { text: c.symbol }), h('small', { text: c.name + ' · ' + quoteName(c.quote?.symbol) })),
    h('div', { class: 'fig' }, fmt.usd(c.marketCapUsd), h('small', { class: changeClass(c.change24hPct), text: c.change24hPct == null ? 'new' : fmt.pct(c.change24hPct) }), h('small', { class: 'vol', text: fmt.usd(c.volume24hUsd) + ' vol' })),
  )));
}

montra().catch((e) => { console.error(e); $('#montra-cell').remove(); });
janus().catch((e) => { console.error(e); $('#founders').replaceChildren(h('p', { class: 'note', text: 'Live data is unavailable right now.' })); });
elysium().catch((e) => { console.error(e); $('.stats4').remove(); });
openGround().catch((e) => { console.error(e); $('#open-ground').remove(); });
