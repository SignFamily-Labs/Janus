// Scrolling tape of Janus coins on Solana: symbol, side, market cap in SOL.
import { h } from '../../site/js/common.js';
import { coinHref, solAvatar, fmtSol } from './board.mjs';

export function ticker(track, coins) {
  if (!track) return;
  const list = [...coins].sort((a, b) => b.mcap - a.mcap).slice(0, 18);
  if (list.length < 3) { track.parentElement.remove(); return; }
  const item = (c) => h('a', { class: 'tk ours', href: coinHref(c), tabindex: '-1' },
    solAvatar(c, 20), h('b', { text: c.symbol }),
    h('span', { class: c.side === 'bull' ? 'up' : c.side === 'bear' ? 'down' : 'muted', text: c.side === 'bull' ? '▲ Bull' : c.side === 'bear' ? '▼ Bear' : 'No side' }),
    h('span', { class: 'muted', text: fmtSol(c.mcap) }));
  // Two copies so the loop is seamless.
  track.replaceChildren(...list.map(item), ...list.map((c) => { const e = item(c); e.setAttribute('aria-hidden', 'true'); return e; }));
  track.style.setProperty('--dur', Math.max(30, list.length * 4) + 's');
  track.parentElement.classList.add('on');
}
