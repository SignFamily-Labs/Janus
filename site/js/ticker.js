// Scrolling tape of the most traded coins on Elysium. Janus coins get a gold mark.
import { get, h, fmt, avatar } from './common.js';
import { janusCoins } from './data.js';

export async function ticker(track) {
  if (!track) return;
  try {
    const [top, mine] = await Promise.all([get('/api/tokens?sort=volume&limit=18'), janusCoins().catch(() => [])]);
    const ours = new Set(mine.map((c) => c.address));
    const items = [...mine.slice(0, 3), ...top.tokens.filter((t) => !ours.has(t.address))];
    const item = (t) => {
      const ch = t.change24hPct;
      return h('a', { class: 'tk' + (ours.has(t.address) ? ' ours' : ''), href: 'coin.html?a=' + t.address, tabindex: '-1' },
        avatar(t, 20), h('b', { text: t.symbol }),
        h('span', { class: ch > 0 ? 'up' : ch < 0 ? 'down' : 'muted', text: ch == null ? 'new' : (ch > 0 ? '▲ ' : ch < 0 ? '▼ ' : '') + Math.abs(ch).toFixed(1) + '%' }),
        h('span', { class: 'muted', text: fmt.usd(t.volume24hUsd) }));
    };
    // Two copies so the loop is seamless.
    track.replaceChildren(...items.map(item), ...items.map((t) => { const e = item(t); e.setAttribute('aria-hidden', 'true'); return e; }));
    track.style.setProperty('--dur', Math.max(30, items.length * 4) + 's');
    track.parentElement.classList.add('on');
  } catch (e) { console.error(e); track.parentElement.remove(); }
}
