// Side coins (engraved PNGs, rendered by art/engine) and the flat split Janus mark for the logo.
import { janusCoin as janusInner, svg } from './marks.js';

const tpl = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
const el = (inner) => { const e = tpl(svg(inner)); e.removeAttribute('width'); e.removeAttribute('height'); e.setAttribute('aria-hidden', 'true'); return e; };

// A Bull coin (blue) or Bear coin (orange): the engraved struck coin, as an <img>.
export function coinFace(side) {
  const s = side === 'bear' ? 'bear' : 'bull', img = document.createElement('img');
  img.src = `img/coin-${s}.png`; img.alt = ''; img.width = img.height = 320; img.decoding = 'async'; img.className = 'coinimg';
  return img;
}

// The split Janus coin (Bull half, Bear half) as an SVG element.
export const janusMark = () => el(janusInner());
