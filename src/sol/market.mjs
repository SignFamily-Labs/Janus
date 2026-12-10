// Browser side of the Solana market feed (/api/sol/market): fetched once per page, plus the rows that show it.
import { h, fmt, changeClass } from '../../site/js/common.js';
import { solAvatar } from './board.mjs';

let feed = null;
export const market = () => (feed ??= fetch('/api/sol/market').then((r) => { if (!r.ok) throw new Error('market ' + r.status); return r.json(); }));

export const dexUrl = (t) => t.url ?? `https://dexscreener.com/solana/${t.mint}`;
export const tokAvatar = (t, size) => solAvatar({ image: t.icon, symbol: t.symbol }, size);
const LAUNCHPAD = { 'pump.fun': 'pump.fun', 'met-dbc': 'Meteora DBC', 'bonk.fun': 'bonk.fun', letsbonk: 'bonk.fun', raydium: 'LaunchLab', 'launchlab': 'LaunchLab', moonshot: 'Moonshot', believe: 'Believe', 'bags.fm': 'Bags', bags: 'Bags' };
export const padName = (p) => (p ? LAUNCHPAD[p] ?? p : null);
const DEX = { pumpswap: 'PumpSwap', raydium: 'Raydium', meteora: 'Meteora', orca: 'Orca', pumpfun: 'pump.fun', launchlab: 'LaunchLab' };
export const dexName = (d) => DEX[d] ?? d;

// A coin's age from its first pool, short: 4m, 3h, 2d.
export function age(at) {
  const t = typeof at === 'string' ? Date.parse(at) : at; if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 3600 ? Math.max(1, Math.round(s / 60)) + 'm' : s < 86400 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + 'd';
}

export const chg = (n, label = '') => h('span', { class: changeClass(n), text: n == null ? '–' : fmt.pct(n) + label });

// One ranked row for a Solana coin. Opens DexScreener in a new tab.
export function mktRow(t, i, sub) {
  return h('a', { class: 'row mrow ext', href: dexUrl(t), target: '_blank', rel: 'noopener noreferrer nofollow', title: `${t.name} on DexScreener` },
    h('span', { class: 'rank', text: String(i + 1).padStart(2, '0') }), tokAvatar(t),
    h('div', { class: 'nm' }, h('b', { text: t.symbol }), h('small', { text: sub ?? t.name })),
    h('div', { class: 'fig' }, fmt.usd(t.mcap), h('small', {}, chg(t.change24h ?? t.change1h, t.change24h != null ? ' 24h' : ' 1h'))));
}

export const usd = (n) => (n == null ? '–' : fmt.usd(n));
