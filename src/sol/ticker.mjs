// Scrolling tape: Janus coins first (side and market cap in SOL), then what's trending on Solana.
import { h, fmt, changeClass } from '../../site/js/common.js';
import { coinHref, solAvatar, fmtSol } from './board.mjs';

export function ticker(track, coins, trending = []) {
  if (!track) return;
  const ours = [...coins].sort((a, b) => b.mcap - a.mcap).slice(0, 12);
  const theirs = trending.slice(0, Math.max(0, 18 - ours.length));
  if (ours.length + theirs.length < 3) { track.parentElement.remove(); return; }
  const mine = (c) => h('a', { class: 'tk ours', href: coinHref(c), tabindex: '-1' },
    solAvatar(c, 20), h('b', { text: c.symbol }),
    h('span', { class: c.side === 'bull' ? 'up' : c.side === 'bear' ? 'down' : 'muted', text: c.side === 'bull' ? '▲ Bull' : c.side === 'bear' ? '▼ Bear' : 'No side' }),
    h('span', { class: 'muted', text: fmtSol(c.mcap, c.pair) }));
  const sol = (t) => h('a', { class: 'tk', href: `https://dexscreener.com/solana/${t.mint}`, target: '_blank', rel: 'noopener noreferrer nofollow', tabindex: '-1' },
    solAvatar({ image: t.icon, symbol: t.symbol }, 20), h('b', { text: t.symbol }),
    h('span', { class: changeClass(t.change24h), text: t.change24h == null ? '' : fmt.pct(t.change24h) }),
    h('span', { class: 'muted', text: fmt.usd(t.mcap) }));
  const items = () => [...ours.map(mine), ...theirs.map(sol)];
  // Two copies so the loop is seamless.
  track.replaceChildren(...items(), ...items().map((e) => { e.setAttribute('aria-hidden', 'true'); return e; }));
  track.style.setProperty('--dur', Math.max(30, (ours.length + theirs.length) * 4) + 's');
  track.parentElement.classList.add('on');
}
