import { janusMark } from './coin-mark.js';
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

export const markSVG = () => janusMark();

// Wallet. Janus never touches the wallet until the visitor clicks Connect. After that it remembers the
// connected address (localStorage) and shows it on every page WITHOUT asking the wallet again: some
// wallets, or browsers with two wallet extensions, open a pop-up for any account check. The wallet is
// only asked again when the visitor connects or signs something.
const KEY = 'janus:wallet';
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a ?? '');
export const wallet = {
  account: null,
  listening: false,
  emit() { window.dispatchEvent(new Event('janus:wallet')); },
  remember(a) { this.account = isAddr(a) ? a.toLowerCase() : null; if (this.account) localStorage.setItem(KEY, this.account); else localStorage.removeItem(KEY); },
  listen() {
    // Subscribing to events never opens a wallet prompt.
    if (this.listening || !window.ethereum?.on) return;
    this.listening = true;
    window.ethereum.on('accountsChanged', (a) => { this.remember(a[0]); this.paint(); this.emit(); });
  },
  init() {
    const saved = localStorage.getItem(KEY);
    this.account = window.ethereum && isAddr(saved) ? saved : null;
    if (!this.account && saved) localStorage.removeItem(KEY);
    this.paint();
    if (this.account) { this.listen(); this.emit(); }
  },
  async connect() {
    if (!window.ethereum) { walletSheet(); throw new Error('No wallet in this browser. Choose your wallet to open Janus inside it.'); }
    const a = await window.ethereum.request({ method: 'eth_requestAccounts' });
    this.remember(a[0]);
    this.listen(); this.paint(); this.emit();
    return this.account;
  },
  disconnect() { this.remember(null); this.paint(); this.emit(); },
  toggle() { return this.account ? this.disconnect() : this.connect().catch((e) => { if (!/No wallet/.test(e.message)) console.error(e); }); },
  paint() {
    const b = $('#connect'); if (!b) return;
    b.replaceChildren(h('i', { class: 'dot', 'aria-hidden': 'true' }), h('span', { text: this.account ? fmt.short(this.account) : 'Connect wallet' }));
    b.classList.toggle('on', !!this.account);
    b.title = this.account ? 'Connected. Click to disconnect.' : '';
  },
};

// No wallet in this browser. On a phone that's normal: Safari and Chrome have none. Offer to reopen this
// same page inside a wallet app's own browser, where connecting works. On a computer, point to an extension.
const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
function walletSheet() {
  document.querySelector('.wsheet')?.remove();
  const here = location.href, bare = here.replace(/^https?:\/\//, ''), enc = encodeURIComponent(here);
  const apps = [
    ['MetaMask', 'https://metamask.app.link/dapp/' + bare, '#f6851b'],
    ['Rabby', 'https://rabby.io/', '#7084ff', true],
    ['Trust Wallet', 'https://link.trustwallet.com/open_url?coin_id=60&url=' + enc, '#0500ff'],
    ['OKX Wallet', 'okx://wallet/dapp/url?dappUrl=' + enc, '#111'],
    ['Coinbase Wallet', 'https://go.cb-w.com/dapp?cb_url=' + enc, '#0052ff'],
  ].filter((a) => MOBILE ? !a[3] : true);
  const close = () => sheet.remove();
  const copy = h('button', { type: 'button', class: 'wcopy', text: 'Copy page link', onclick: async () => { try { await navigator.clipboard.writeText(here); copy.textContent = 'Copied. Paste it in your wallet’s browser.'; } catch { prompt('Copy this link', here); } } });
  const sheet = h('div', { class: 'wsheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Connect a wallet', onclick: (e) => { if (e.target === sheet) close(); } },
    h('div', { class: 'wcard' },
      h('button', { type: 'button', class: 'wx', 'aria-label': 'Close', text: '×', onclick: close }),
      h('h3', { text: MOBILE ? 'Open Janus in your wallet' : 'No wallet found' }),
      h('p', { text: MOBILE ? 'Phone browsers can’t reach a wallet directly. Pick your wallet app and Janus opens inside it, ready to connect.' : 'Install a browser wallet extension such as MetaMask or Rabby, then reload this page.' }),
      MOBILE ? h('div', { class: 'wlist' }, apps.map(([name, href, c]) => h('a', { class: 'wapp', href, rel: 'noopener' }, h('i', { style: 'background:' + c, text: name[0] }), h('span', { text: name }), h('b', { text: '↗' }))))
        : h('div', { class: 'wlist' }, h('a', { class: 'wapp', href: 'https://metamask.io/download/', target: '_blank', rel: 'noopener noreferrer' }, h('i', { style: 'background:#f6851b', text: 'M' }), h('span', { text: 'Get MetaMask' }), h('b', { text: '↗' })), h('a', { class: 'wapp', href: 'https://rabby.io/', target: '_blank', rel: 'noopener noreferrer' }, h('i', { style: 'background:#7084ff', text: 'R' }), h('span', { text: 'Get Rabby' }), h('b', { text: '↗' }))),
      MOBILE ? h('div', { class: 'wfoot' }, h('small', { text: 'Other wallet? Open its built-in browser and visit this page.' }), copy) : null));
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
  document.body.append(sheet);
}

// A cream pill that sits under the current page and glides to whatever you point at.
function slider(nav) {
  const ind = nav.querySelector('.nav-ind'), links = [...nav.querySelectorAll('a')];
  const home = () => nav.querySelector('a[aria-current=page]');
  const to = (a) => {
    if (!a) { ind.style.opacity = '0'; return; }
    ind.style.opacity = '1'; ind.style.width = a.offsetWidth + 'px'; ind.style.transform = `translateX(${a.offsetLeft}px)`;
    for (const l of links) l.classList.toggle('lit', l === a);
  };
  for (const a of links) { a.addEventListener('pointerenter', () => to(a)); a.addEventListener('focus', () => to(a)); }
  nav.addEventListener('pointerleave', () => to(home()));
  nav.addEventListener('focusout', () => to(home()));
  const settle = () => { ind.style.transition = 'none'; to(home()); ind.offsetWidth; ind.style.transition = ''; };
  settle(); new ResizeObserver(settle).observe(nav); document.fonts?.ready.then(settle);
}

export function mountChrome(active) {
  if (!document.querySelector('link[rel=icon]')) document.head.append(h('link', { rel: 'icon', href: 'favicon.svg', type: 'image/svg+xml' }));
  const ph = document.querySelector('.pagehead');
  if (ph) import('./engrave.js').then(({ scene }) => scene(ph, 'right', { face: ph.dataset.face }));
  const nav = [['/explore', 'Explore'], ['/launch', 'Launch'], ['/me', 'My coins'], ['/rules', 'Rules']];
  const top = h('header', { class: 'top' }, h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: '/', 'aria-label': 'Janus home' }, markSVG(), 'JANUS'),
    h('nav', { class: 'navring' }, h('i', { class: 'nav-ind', 'aria-hidden': 'true' }), nav.map(([href, label], i) => h('a', { href, ...(href === active ? { 'aria-current': 'page' } : {}) }, h('small', { text: '0' + (i + 1) }), h('span', { text: label })))),
    h('div', { class: 'right' }, h('button', { class: 'btn', id: 'connect', type: 'button', text: 'Connect wallet', onclick: () => wallet.toggle() })),
  ));
  document.body.prepend(top);
  slider(top.querySelector('nav'));
  // Pages that open on a blue section get a see-through header that floats over the engraving,
  // then turns into a frosted bar once the page scrolls.
  const first = document.querySelector('main')?.firstElementChild;
  if (first && first.matches('.hero, .pagehead')) {
    document.body.classList.add('overlay');
    const size = () => document.documentElement.style.setProperty('--toph', top.offsetHeight + 'px');
    size(); new ResizeObserver(size).observe(top);
    const solid = () => top.classList.toggle('solid', scrollY > 24);
    solid(); addEventListener('scroll', solid, { passive: true });
  }
  document.body.append(h('footer', {}, h('div', { class: 'wrap' },
    h('nav', {}, nav.map(([href, label]) => h('a', { href, text: label }))),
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
