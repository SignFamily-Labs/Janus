// Shared helpers: API, DOM builder, formatters, header/footer, wallet, reveal.
export const API = 'https://api.montramarkets.xyz';
export const MONTRA = 'https://montramarkets.xyz';

export async function get(path) {
  const r = await fetch(API + path, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(path + ' ' + r.status);
  return r.json();
}

// DOM builder. Never uses innerHTML: coin names and images are written by launchers.
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const fmt = {
  usd(n) {
    if (n == null || Number.isNaN(n)) return 'n/a';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return '$' + (n / 1e3).toFixed(1) + 'k';
    if (n >= 1e3) return '$' + Math.round(n).toLocaleString('en-US');
    if (n >= 1) return '$' + n.toFixed(2);
    if (n === 0) return '$0';
    return '$' + n.toPrecision(2);
  },
  int: (n) => (n == null ? 'n/a' : Number(n).toLocaleString('en-US')),
  pct: (n) => (n == null ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'),
  short: (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : ''),
  token(raw, dec = 18, digits = 4) {
    const n = Number(BigInt(raw || '0')) / 10 ** dec;
    return n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(n >= 1 ? 2 : digits);
  },
  ago(ms) {
    const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  },
};
export const changeClass = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : '');

export function avatar(t, size) {
  const box = h('span', { class: 'av' });
  if (size) { box.style.width = box.style.height = size + 'px'; }
  if (typeof t.imageUrl === 'string' && t.imageUrl.startsWith(API + '/')) box.append(h('img', { src: t.imageUrl, alt: '', loading: 'lazy' }));
  else box.textContent = (t.symbol ?? '?').slice(0, 2).toUpperCase();
  return box;
}

export function sideBadge(side) {
  if (side === 'bull') return h('span', { class: 'badge bull', text: '▲ Bull' });
  if (side === 'bear') return h('span', { class: 'badge bear', text: '▼ Bear' });
  return h('span', { class: 'badge none', text: 'No side' });
}

const MARK = `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14.5" fill="none" stroke="#c9a961" stroke-width="1.2"/><path d="M16 1.5a14.5 14.5 0 0 0 0 29z" fill="#ece5d6"/><path d="M16 1.5v29" stroke="#c9a961" stroke-width="1.2"/></svg>`;
export const markSVG = () => { const t = document.createElement('template'); t.innerHTML = MARK; return t.content.firstChild; };

// Wallet (silent by default; only prompts when the user clicks Connect).
export const wallet = {
  account: null,
  async init() {
    if (!window.ethereum) return;
    try { const a = await window.ethereum.request({ method: 'eth_accounts' }); this.account = a[0] ?? null; } catch {}
    window.ethereum.on?.('accountsChanged', (a) => { this.account = a[0] ?? null; this.paint(); window.dispatchEvent(new Event('janus:wallet')); });
    this.paint();
  },
  async connect() {
    if (!window.ethereum) { alert('No wallet found. Install an EVM wallet such as MetaMask.'); return; }
    const a = await window.ethereum.request({ method: 'eth_requestAccounts' });
    this.account = a[0] ?? null;
    this.paint();
    window.dispatchEvent(new Event('janus:wallet'));
  },
  paint() { const b = $('#connect'); if (b) b.textContent = this.account ? fmt.short(this.account) : 'Connect wallet'; },
};

export function mountChrome(active) {
  if (!document.querySelector('link[rel=icon]')) document.head.append(h('link', { rel: 'icon', href: 'favicon.svg', type: 'image/svg+xml' }));
  const ph = document.querySelector('.pagehead');
  if (ph) import('./coin-mark.js').then(({ coinFace }) => { const d = h('div', { class: 'ph-coin', 'aria-hidden': 'true' }); d.append(coinFace(ph.dataset.face)); ph.append(d); });
  const nav = [['explore.html', 'Explore'], ['launch.html', 'Launch'], ['me.html', 'My coins'], ['rules.html', 'Rules']];
  const top = h('header', { class: 'top' }, h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: 'index.html', 'aria-label': 'Janus home' }, markSVG(), 'JANUS'),
    h('nav', {}, nav.map(([href, label]) => h('a', { href, ...(href === active ? { 'aria-current': 'page' } : {}), text: label }))),
    h('div', { class: 'right' }, h('button', { class: 'btn', id: 'connect', type: 'button', text: 'Connect wallet', onclick: () => wallet.connect().catch(console.error) })),
  ));
  document.body.prepend(top);
  document.body.append(h('footer', {}, h('div', { class: 'wrap' },
    h('p', {}, 'Janus is a launchpad front-end on Elysium, built on Montra. Not affiliated with Montra. Prices are set only by trading and a coin can fall to almost nothing. Bear is a game, not a short. Nothing here is financial advice or a promise of yield.'),
    h('nav', {}, nav.map(([href, label]) => h('a', { href, text: label })), h('a', { href: MONTRA, target: '_blank', rel: 'noopener noreferrer', text: 'Montra ↗' })),
  )));
  wallet.init();
}

export function reveal() {
  const els = $$('.reveal');
  if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
  els.forEach((e) => io.observe(e));
}

export function countUp(el, to, format) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !to) { el.textContent = format(to); return; }
  const t0 = performance.now(), dur = 900;
  const tick = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = format(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
