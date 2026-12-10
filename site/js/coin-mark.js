// Side coins for page heads, side cards and badges: direction A (Flat) from marks.js.
import { sideCoin, janusCoin as janusInner, svg } from './marks.js';

const tpl = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
const el = (inner) => { const e = tpl(svg(inner)); e.removeAttribute('width'); e.removeAttribute('height'); e.setAttribute('aria-hidden', 'true'); return e; };

// A Bull coin (blue) or Bear coin (orange) as an SVG element.
export const coinFace = (side) => el(sideCoin(side === 'bear' ? 'bear' : 'bull'));

// The split Janus coin (Bull half, Bear half) as an SVG element.
export const janusMark = () => el(janusInner());
