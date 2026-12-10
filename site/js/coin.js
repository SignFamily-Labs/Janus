import { SOCIAL_ICONS } from './social-icons.js';
import { mountChrome, get, fmt, h, $, avatar, sideBadge, changeClass, wallet } from './common.js';
import { parseSide, quoteName, janusCoins, founders } from './data.js';

mountChrome('explore.html');
const addr = (new URLSearchParams(location.search).get('a') ?? '').toLowerCase();
const app = $('#app');
const ranges = { '5m': 288, '1h': 168, '1d': 90 };
let site = {};

const copy = (text, btn) => navigator.clipboard?.writeText(text).then(() => { const o = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = o), 1200); });
const addrRow = (label, a) => h('div', { style: 'margin-bottom:14px' }, h('div', { class: 'note', text: label }), h('div', { style: 'display:flex;gap:10px;align-items:center' }, h('span', { class: 'addr', text: a }), h('button', { class: 'chip', type: 'button', text: 'Copy', onclick: (e) => copy(a, e.target) })));

// Single-series line chart with hover crosshair and tooltip. Colour follows the coin's side.
function chart(box, candles, d, color) {
  box.replaceChildren();
  const usdK = d.quote.usd ?? 0;
  const pts = candles.map((c) => ({ t: c.t, v: Number(c.close) * (c.quoteUsd ?? usdK) }));
  if (pts.length < 2) { box.append(h('div', { class: 'none', text: pts.length ? 'Only one trade window so far.' : 'No trades yet. The chart starts with the first trade.' })); return; }
  const W = 800, H = 300, L = 8, R = 62, T = 14, B = 26;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  if (hi === lo) { hi *= 1.01; lo *= 0.99; }
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R), y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ns = 'http://www.w3.org/2000/svg';
  const el = (n, a) => { const e = document.createElementNS(ns, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Price chart' });
  for (let i = 0; i < 3; i++) { // recessive grid + y labels (text in text ink, not series colour)
    const v = lo + ((hi - lo) * i) / 2, yy = y(v);
    svg.append(el('line', { x1: L, x2: W - R, y1: yy, y2: yy, stroke: 'rgba(29,34,196,.12)', 'stroke-width': 1 }));
    const tx = el('text', { x: W - R + 8, y: yy + 4, fill: '#7377b8', 'font-size': 11, 'font-family': 'ui-monospace,Menlo,monospace' }); tx.textContent = fmt.usd(v); svg.append(tx);
  }
  const line = pts.map((p, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.v).toFixed(1)).join(' ');
  const gid = 'g' + Math.random().toString(36).slice(2, 7);
  const defs = el('defs', {}); const lg = el('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
  lg.append(el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.22 }), el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 })); defs.append(lg); svg.append(defs);
  svg.append(el('path', { d: line + ` L${x(pts.length - 1)} ${H - B} L${x(0)} ${H - B} Z`, fill: `url(#${gid})` }), el('path', { d: line, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }));
  const cross = el('line', { y1: T, y2: H - B, stroke: 'rgba(29,34,196,.35)', 'stroke-width': 1, opacity: 0 }); const dot = el('circle', { r: 4.5, fill: color, stroke: '#f3eedb', 'stroke-width': 2, opacity: 0 });
  svg.append(cross, dot);
  const tip = h('div', { class: 'tip' }); box.append(svg, tip);
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - L) / (W - L - R)) * (pts.length - 1)))), p = pts[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.v)); cross.setAttribute('opacity', 1); dot.setAttribute('opacity', 1);
    tip.textContent = `${fmt.usd(p.v)} · ${new Date(p.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    tip.style.left = (x(i) / W) * r.width + 'px'; tip.style.top = (y(p.v) / H) * r.height + 'px'; tip.style.opacity = 1;
  });
  svg.addEventListener('pointerleave', () => { cross.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); tip.style.opacity = 0; });
}

function feeCard(d, claimBox) {
  const card = h('div', { class: 'card' }, h('h3', { text: 'Where the fees go' }));
  const label = (a) => (a.toLowerCase() === addr ? ['Holders', '#aeb0ee'] : site.treasury && a.toLowerCase() === site.treasury.toLowerCase() ? ['Janus', '#0f137a'] : a.toLowerCase() === d.creator?.toLowerCase() ? ['Creator', '#4f54e6'] : [fmt.short(a), '#cfc6a4']);
  const s = d.splitter;
  if (s?.recipients?.length) {
    const parts = s.recipients.map((a, i) => ({ share: s.shares[i], ...Object.fromEntries([['name', label(a)[0]], ['color', label(a)[1]]]) }));
    card.append(h('div', { class: 'splitbar' }, parts.map((p) => h('i', { style: `flex:${p.share};background:${p.color}`, title: p.name }))),
      h('div', { class: 'legend' }, parts.map((p) => h('div', {}, h('span', { class: 'sw', style: `background:${p.color}` }), p.name, h('b', { text: (p.share / 100).toFixed(0) + '%' })))));
    card.append(h('p', { class: 'note', style: 'margin-top:14px', text: 'Share of the creator side of each fee, fixed at launch. A 0.4% protocol fee also comes off every trade.' }));
  } else card.append(h('p', { class: 'note', text: 'Creator fees go to ' + ({ holders: 'the token holders', creator: 'the creator', wallet: 'one wallet' }[d.recipientKind] ?? 'a wallet') + '. This coin was not launched with the Janus split.' }));
  card.append(h('h4', { class: 'claims-h', text: 'Your fees' }), claimBox);
  return card;
}

// Links the creator set (Montra keeps them in the coin's metadata). Only plain web links are shown.
const LINKS = [['twitter', 'X'], ['telegram', 'Telegram'], ['website', 'Website'], ['discord', 'Discord']];
function links(meta = {}) {
  const out = [];
  for (const [k, label] of LINKS) {
    try { const u = new URL(String(meta[k] ?? '')); if (u.protocol === 'https:' || u.protocol === 'http:') out.push(h('a', { class: 'soclink', href: u.href, target: '_blank', rel: 'noopener noreferrer nofollow ugc', title: label + ' · ' + u.hostname }, icon(k), label)); } catch {}
  }
  return out.length ? h('div', { class: 'soclinks' }, out) : null;
}

function icon(k) { const s = document.createElement('span'); s.className = 'soc-i ' + k; s.innerHTML = SOCIAL_ICONS[k]; return s; }

async function main() {
  if (!/^0x[0-9a-f]{40}$/.test(addr)) { app.replaceChildren(h('div', { class: 'empty', style: 'margin:80px 0' }, h('h3', { text: 'Coin not found' }), h('a', { class: 'btn', href: 'explore.html', text: 'Back to Explore' }))); return; }
  site = await fetch('site.json').then((r) => r.json()).catch(() => ({}));
  const [d, trades, holders] = await Promise.all([get('/api/tokens/' + addr), get(`/api/tokens/${addr}/trades?limit=12`).catch(() => ({ trades: [] })), get(`/api/tokens/${addr}/holders?limit=8`).catch(() => ({ holders: [] }))]);
  document.title = `${d.symbol} · Janus`;
  const side = parseSide(d.description);
  const color = side === 'bear' ? '#e4521f' : side === 'bull' ? '#1d22c4' : '#7377b8';
  const dec = d.quote.decimals;

  const range = { cur: '1h' };
  const box = h('div', { class: 'chartbox' });
  const rangeBar = h('div', { class: 'range' });
  const load = async () => { const c = await get(`/api/tokens/${addr}/candles?interval=${range.cur}&limit=${ranges[range.cur]}`).catch(() => ({ candles: [] })); chart(box, c.candles, d, color); };
  const paintRange = () => rangeBar.replaceChildren(...Object.keys(ranges).map((k) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(range.cur === k), text: k, onclick: () => { range.cur = k; paintRange(); load(); } })));
  paintRange(); load();

  const tradeRows = trades.trades.map((t) => h('tr', {}, h('td', { class: t.isBuy ? 'up' : 'down', text: t.isBuy ? 'Buy' : 'Sell' }), h('td', { class: 'n', text: fmt.token(t.quoteAmount, dec) + ' ' + quoteName(d.quote.symbol) }), h('td', { class: 'n', text: fmt.token(t.tokenAmount, 18, 2) }), h('td', { text: fmt.short(t.sender) }), h('td', { class: 'n', text: fmt.ago(t.t) })));
  const holderRows = holders.holders.map((x, i) => h('tr', {}, h('td', { class: 'muted', text: String(i + 1) }), h('td', { class: 'addr', text: fmt.short(x.address) + (x.isCreator ? ' · creator' : '') }), h('td', { class: 'n', text: x.pct.toFixed(2) + '%' })));
  const grad = d.graduation?.progressBps ?? 0;

  // Buy and sell panel: loads the trade bundle (viem) on demand.
  const tradeCard = h('div', { class: 'card trade', id: 'trade' }, h('p', { class: 'note', text: 'Loading the market…' }));
  const claimBox = h('div', { class: 'claims' });
  const chainKit = Promise.all([import('../trade.bundle.js?v=2'), get('/api/config')]);
  chainKit.then(([m, cfg]) => m.mountTrade(tradeCard, { coin: d, wallet, h, quoteLabel: quoteName(d.quote.symbol), site, cfg, onTraded: () => setTimeout(load, 2500) }))
    .catch((e) => { console.error(e); tradeCard.replaceChildren(h('h3', { text: 'Trading' }), h('p', { class: 'note', text: 'Trading is unavailable for this coin right now.' })); });
  // Claims: creator / Janus slot, holder rewards, and releasing the holders' share.
  chainKit.then(([m, cfg]) => m.mountClaims(claimBox, { coin: d, wallet, h, site, cfg, quoteLabel: quoteName(d.quote.symbol) }))
    .catch((e) => { console.error(e); claimBox.replaceChildren(h('p', { class: 'note', text: 'Fee balances are unavailable right now.' })); });

  const firsts = side ? founders(await janusCoins().catch(() => [])) : {};
  const isFounder = side && firsts[side]?.address === addr;
  app.replaceChildren(
    side ? h('div', { class: 'sideband ' + side }, h('span', { text: side === 'bull' ? '▲ This coin fights for the Bulls' : '▼ This coin fights for the Bears' }), isFounder ? h('b', { text: side === 'bull' ? 'Founder of the Bulls' : 'Founder of the Bears' }) : null, h('a', { href: 'launch.html?side=' + side, text: 'Launch for this side →' })) : document.createTextNode(''),
    h('div', { class: 'coinhead', 'data-side': side ?? 'none' }, avatar(d, 76),
      h('div', {}, h('h1', { text: d.name }), h('div', { class: 'meta' }, h('span', { class: 'mono', text: '$' + d.symbol }), sideBadge(side), h('span', { class: 'pill', text: 'Paired with ' + quoteName(d.quote.symbol) }), h('span', { class: 'muted', style: 'font-size:13px', text: 'Launched ' + fmt.ago(d.launchedAt) })), links(d.metadata)),
      h('div', { class: 'cta' }, h('a', { class: 'btn primary', href: '#trade', text: 'Buy or sell ↓', onclick: (e) => { e.preventDefault(); tradeCard.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }))),
    h('div', { class: 'cgrid' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('div', { style: 'display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:10px;margin-bottom:6px' },
          h('div', {}, h('div', { class: 'mono', style: 'font-size:34px;letter-spacing:-.02em', text: d.priceUsd != null ? (d.priceUsd < 0.01 ? '$' + d.priceUsd.toPrecision(3) : fmt.usd(d.priceUsd)) : 'n/a' }), h('span', { class: changeClass(d.change24hPct), text: d.change24hPct == null ? 'No trades in 24h' : fmt.pct(d.change24hPct) + ' 24h' })), rangeBar), box),
        h('div', { class: 'card' }, h('h3', { text: 'Recent trades' }), trades.trades.length ? h('div', { class: 'tablewrap', style: 'border:0;background:none' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Side' }), h('th', { class: 'n', text: 'Paid or got' }), h('th', { class: 'n', text: d.symbol }), h('th', { text: 'Trader' }), h('th', { class: 'n', text: 'When' }))), h('tbody', {}, tradeRows))) : h('p', { class: 'note', text: 'No trades yet.' }))),
      h('div', { class: 'stack' },
        tradeCard,
        h('div', { class: 'card' }, h('div', { class: 'kv' },
          h('div', {}, h('b', { text: fmt.usd(d.marketCapUsd) }), h('span', { text: 'Market cap' })), h('div', {}, h('b', { text: fmt.usd(d.volume24hUsd) }), h('span', { text: '24h volume' })),
          h('div', {}, h('b', { text: fmt.int(d.holders) }), h('span', { text: 'Holders' })), h('div', {}, h('b', { text: fmt.int(d.swaps) }), h('span', { text: 'Trades' })),
          h('div', {}, h('b', { text: ((d.totalFeePips ?? 0) / 10000).toFixed(1) + '%' }), h('span', { text: 'Trading fee' })), h('div', {}, h('b', { text: d.liquiditySealed ? 'Sealed' : 'Locked' }), h('span', { text: 'Liquidity' }))),
          h('div', { style: 'margin-top:20px' }, h('div', { class: 'note', style: 'display:flex;justify-content:space-between' }, h('span', { text: 'Progress to graduation line' }), h('span', { class: 'mono', text: Math.min(100, grad / 100).toFixed(0) + '%' })), h('div', { class: 'progress' }, h('i', { style: `width:${Math.min(100, grad / 100)}%` })))),
        feeCard(d, claimBox),
        h('div', { class: 'card' }, h('h3', { text: 'Top holders' }), holders.holders.length ? h('table', {}, h('tbody', {}, holderRows)) : h('p', { class: 'note', text: 'No holders yet.' }), h('p', { class: 'note', style: 'margin-top:10px', text: `Top 10 hold ${(holders.top10Pct ?? 0).toFixed(1)}%. ${(holders.inPoolPct ?? 0).toFixed(1)}% is still in the pool.` })),
        h('div', { class: 'card' }, h('h3', { text: 'Details' }), addrRow('Token', addr), addrRow('Creator', d.creator), d.description ? h('p', { class: 'note', style: 'white-space:pre-line', text: d.description }) : null,
          h('p', { class: 'note', text: 'Prices are set only by trading. Names, images and links are written by the creator and are not endorsed by Janus.' })))));
}
main().catch((e) => { console.error(e); app.replaceChildren(h('div', { class: 'empty', style: 'margin:80px 0' }, h('h3', { text: 'Could not load this coin' }), h('p', { text: String(e.message) }), h('a', { class: 'btn', href: 'explore.html', text: 'Back to Explore' }))); });
