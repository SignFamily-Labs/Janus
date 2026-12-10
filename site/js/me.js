import { mountChrome, wallet, get, fmt, h, $, avatar, sideBadge, changeClass, MONTRA } from './common.js';
import { janusCoins } from './data.js';

mountChrome('me.html');
const body = $('#body');

function table(head, rows) {
  return h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, head.map(([t, n]) => h('th', { class: n ? 'n' : '', text: t })))), h('tbody', {}, rows)));
}
const coinCell = (c) => h('td', {}, h('div', { class: 'coincell' }, avatar(c), h('div', {}, h('a', { href: 'coin.html?a=' + c.address }, h('b', { text: c.symbol })), h('small', { text: c.name }))));

async function render() {
  const a = wallet.account;
  if (!a) { return; }
  $('#who').textContent = a;
  body.replaceChildren(h('p', { class: 'muted', text: 'Loading…' }));
  const [coins, held] = await Promise.all([janusCoins().catch(() => []), get(`/api/wallets/${a}/holdings?limit=100`).catch(() => ({ holdings: [] }))]);
  const mine = coins.filter((c) => c.creator?.toLowerCase() === a.toLowerCase());
  const sideOf = Object.fromEntries(coins.map((c) => [c.address, c.side]));
  const total = held.holdings.reduce((n, x) => n + (x.valueUsd ?? 0), 0);

  body.replaceChildren(
    h('div', { class: 'metrics', style: 'margin:0 0 56px' },
      h('div', { class: 'metric' }, h('b', { text: String(mine.length) }), h('span', { text: 'Coins you launched' })),
      h('div', { class: 'metric' }, h('b', { text: String(held.holdings.length) }), h('span', { text: 'Coins you hold' })),
      h('div', { class: 'metric' }, h('b', { text: fmt.usd(total) }), h('span', { text: 'Holdings value' })),
      h('div', { class: 'metric' }, h('b', { text: fmt.usd(mine.reduce((n, c) => n + (c.volume24hUsd ?? 0), 0)) }), h('span', { text: '24h volume of your coins' }))),
    h('h2', { style: 'font-size:34px;margin-bottom:20px', text: 'Launched on Janus' }),
    mine.length ? table([['Coin'], ['Side'], ['Market cap', 1], ['24h volume', 1], ['Holders', 1]], mine.map((c) => h('tr', {}, coinCell(c), h('td', {}, sideBadge(c.side)), h('td', { class: 'n', text: fmt.usd(c.marketCapUsd) }), h('td', { class: 'n', text: fmt.usd(c.volume24hUsd) }), h('td', { class: 'n', text: fmt.int(c.holders) }))))
      : h('div', { class: 'empty' }, h('h3', { text: 'Nothing launched yet' }), h('p', { text: 'Pick a side and launch your first coin.' }), h('a', { class: 'btn primary', href: 'launch.html', text: 'Launch a coin' })),
    mine.length ? h('p', { class: 'note', style: 'margin-top:14px', text: 'Creator fee claims are made on Montra for now. Buying and selling happen right here on each coin page.' }) : null,
    h('h2', { style: 'font-size:34px;margin:64px 0 20px', text: 'Holdings' }),
    held.holdings.length ? table([['Coin'], ['Side'], ['Balance', 1], ['Value', 1], ['24h', 1]], held.holdings.map((x) => h('tr', {}, coinCell(x), h('td', {}, sideBadge(sideOf[x.address] ?? null)), h('td', { class: 'n', text: fmt.token(x.balance, 18, 2) }), h('td', { class: 'n', text: fmt.usd(x.valueUsd) }), h('td', { class: 'n ' + changeClass(x.change24hPct), text: fmt.pct(x.change24hPct) }))))
      : h('div', { class: 'empty' }, h('p', { style: 'margin:0', text: 'This wallet holds no Elysium launches.' })),
    h('p', { class: 'note', style: 'margin-top:14px', text: 'Read live from Elysium for this address. Janus only reads your wallet address; it never asks to move funds here.' }),
  );
}
$('#go')?.addEventListener('click', () => wallet.connect().catch(console.error));
window.addEventListener('janus:wallet', () => { if (wallet.account) render().catch(console.error); else location.reload(); });
if (wallet.account) render().catch(console.error); // already connected on an earlier page
