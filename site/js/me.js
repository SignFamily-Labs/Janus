import { mountChrome, wallet, get, fmt, h, $, avatar, sideBadge, changeClass } from './common.js';
import { janusCoins, quoteName } from './data.js';

mountChrome('/me');
const body = $('#body');

function table(head, rows) {
  return h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, head.map(([t, n]) => h('th', { class: n ? 'n' : '', text: t })))), h('tbody', {}, rows)));
}
const coinCell = (c) => h('td', {}, h('div', { class: 'coincell' }, avatar(c), h('div', {}, h('a', { href: '/coin?a=' + c.address }, h('b', { text: c.symbol })), h('small', { text: c.name }))));

async function render() {
  const a = wallet.account;
  if (!a) { return; }
  $('#who').textContent = a;
  body.replaceChildren(h('p', { class: 'muted', text: 'Loading…' }));
  const [coins, held] = await Promise.all([janusCoins().catch(() => []), get(`/api/wallets/${a}/holdings?limit=100`).catch(() => ({ holdings: [] }))]);
  const mine = coins.filter((c) => c.creator?.toLowerCase() === a.toLowerCase());
  const sideOf = Object.fromEntries(coins.map((c) => [c.address, c.side]));
  const total = held.holdings.reduce((n, x) => n + (x.valueUsd ?? 0), 0);
  const claimList = h('div', { class: 'claimlist' }, h('p', { class: 'muted', text: 'Checking your fees…' }));
  fees(a, coins, mine, held.holdings, claimList).catch((e) => { console.error(e); claimList.replaceChildren(h('p', { class: 'note', text: 'Fee balances are unavailable right now.' })); });

  body.replaceChildren(
    h('div', { class: 'metrics', style: 'margin:0 0 56px' },
      h('div', { class: 'metric' }, h('b', { text: String(mine.length) }), h('span', { text: 'Coins you launched' })),
      h('div', { class: 'metric' }, h('b', { text: String(held.holdings.length) }), h('span', { text: 'Coins you hold' })),
      h('div', { class: 'metric' }, h('b', { text: fmt.usd(total) }), h('span', { text: 'Holdings value' })),
      h('div', { class: 'metric' }, h('b', { text: fmt.usd(mine.reduce((n, c) => n + (c.volume24hUsd ?? 0), 0)) }), h('span', { text: '24h volume of your coins' }))),
    h('h2', { style: 'font-size:var(--fs-40);margin-bottom:20px', text: 'Launched on Janus' }),
    mine.length ? table([['Coin'], ['Side'], ['Market cap', 1], ['24h volume', 1], ['Holders', 1]], mine.map((c) => h('tr', {}, coinCell(c), h('td', {}, sideBadge(c.side)), h('td', { class: 'n', text: fmt.usd(c.marketCapUsd) }), h('td', { class: 'n', text: fmt.usd(c.volume24hUsd) }), h('td', { class: 'n', text: fmt.int(c.holders) }))))
      : h('div', { class: 'empty' }, h('h3', { text: 'Nothing launched yet' }), h('p', { text: 'Pick a side and launch your first coin.' }), h('a', { class: 'btn primary', href: '/launch', text: 'Launch a coin' })),
    h('h2', { style: 'font-size:var(--fs-40);margin:64px 0 20px', text: 'Fees to claim' }),
    claimList,
    h('h2', { style: 'font-size:var(--fs-40);margin:64px 0 20px', text: 'Holdings' }),
    held.holdings.length ? table([['Coin'], ['Side'], ['Balance', 1], ['Value', 1], ['24h', 1]], held.holdings.map((x) => h('tr', {}, coinCell(x), h('td', {}, sideBadge(sideOf[x.address] ?? null)), h('td', { class: 'n', text: fmt.token(x.balance, 18, 2) }), h('td', { class: 'n', text: fmt.usd(x.valueUsd) }), h('td', { class: 'n ' + changeClass(x.change24hPct), text: fmt.pct(x.change24hPct) }))))
      : h('div', { class: 'empty' }, h('p', { style: 'margin:0', text: 'This wallet holds no Elysium launches.' })),
    h('p', { class: 'note', style: 'margin-top:14px', text: 'Read live from Elysium for this address. Janus only asks your wallet to sign when you press Claim.' }),
  );
}
// Creator shares, Janus's slot and holder rewards, across the coins this wallet launched or holds.
async function fees(a, coins, mine, holdings, box) {
  const [m, cfg, site] = await Promise.all([import('../trade.bundle.js?v=5'), get('/api/config'), fetch('site.json').then((r) => r.json())]);
  const isTreasury = site.treasury && a.toLowerCase() === site.treasury.toLowerCase();
  const pick = new Map((isTreasury ? coins : mine).map((c) => [c.address, c]));
  for (const x of holdings.slice(0, 40)) if (!pick.has(x.address)) pick.set(x.address, null);
  const list = await Promise.all([...pick].map(([addr, c]) => (c?.pool ? c : get('/api/tokens/' + addr).catch(() => null))));
  const items = list.filter((c) => c?.pool);
  const state = new Map(); // row -> empty? (true/false), unset until its first read
  const rows = [];
  const update = () => {
    const any = [...state.values()].some((e) => e === false);
    if (any) { if (!box.contains(rows[0])) box.replaceChildren(...rows); return; }
    if (state.size === items.length) box.replaceChildren(h('div', { class: 'empty' }, h('p', { style: 'margin:0', text: 'Nothing to claim right now. Fees show up here as your coins trade.' })));
  };
  for (const c of items) {
    const slot = h('div', { class: 'claims compact' });
    const row = h('div', { class: 'claimrow', hidden: true }, h('a', { class: 'coincell', href: '/coin?a=' + c.address }, avatar(c), h('div', {}, h('b', { text: c.symbol }), h('small', { text: c.name }))), slot);
    rows.push(row);
    m.mountClaims(slot, { coin: c, wallet, h, site, cfg, quoteLabel: quoteName(c.quote.symbol), compact: true, onEmpty: (empty) => { row.hidden = empty; state.set(row, empty); update(); } })
      .catch((e) => { console.error(e); state.set(row, true); update(); });
  }
  update();
}

$('#go')?.addEventListener('click', () => wallet.connect().catch(console.error));
window.addEventListener('janus:wallet', () => { if (wallet.account) render().catch(console.error); else location.reload(); });
if (wallet.account) render().catch(console.error); // already connected on an earlier page
