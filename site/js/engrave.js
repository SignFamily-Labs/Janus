// Live engraved backgrounds: the Bull and the Bear sculpted and cut in lines, sized to whatever box they fill.
// Layouts: 'pair' (home hero), 'right' (page heads, one face), 'center' (closing band), 'strip' (board panel).
import { relief, light, engrave } from './engrave-core.js';

const BLUE = '#1d22c4', CREAM = '#f3eedb', ORANGE = '#e4521f';

// Where the heads go, in work pixels. h = head height. calm = an ellipse where lines go quiet (behind text).
function place(layout, w, h, face, top = 0) {
  const narrow = w < 700;
  if (layout === 'pair') {
    if (narrow) { const hh = w * 0.34; return { heads: [{ kind: 'bull', x: w * 0.2, y: top + hh * 0.62, h: hh }, { kind: 'bear', x: w * 0.8, y: top + hh * 0.62, h: hh }], calm: { x: w / 2, y: h * 0.56, rx: w * 0.62, ry: h * 0.34, a: 0.88 } }; }
    const hh = Math.min(h * 0.44, w * 0.21);
    const y = Math.max(h * 0.34, top + hh * 0.6);
    return { heads: [{ kind: 'bull', x: w * 0.15, y, h: hh }, { kind: 'bear', x: w * 0.85, y, h: hh }], calm: { x: w / 2, y: h * 0.6, rx: w * 0.3, ry: h * 0.32, a: 0.75 } };
  }
  if (layout === 'right') { const room = h - top, hh = Math.min(room * 0.85, narrow ? w * 0.5 : w * 0.3); return { heads: [{ kind: face === 'bear' ? 'bear' : 'bull', x: w - hh * (narrow ? 0.45 : 0.75), y: top + room * 0.5, h: hh }] }; }
  if (layout === 'center') { const hh = Math.min(h * 0.62, w * 0.2); return { heads: [{ kind: 'bull', x: w * (narrow ? 0.1 : 0.17), y: h * 0.5, h: hh }, { kind: 'bear', x: w * (narrow ? 0.9 : 0.83), y: h * 0.5, h: hh }], calm: { x: w / 2, y: h / 2, rx: w * 0.3, ry: h * 0.4, a: 0.75 } }; }
  // strip
  const hh = Math.min(h * 0.85, w * 0.16);
  return { heads: [{ kind: 'bull', x: w * 0.1, y: h * 0.55, h: hh }, { kind: 'bear', x: w * 0.9, y: h * 0.55, h: hh }] };
}

function paint(canvas, layout, face) {
  const r = canvas.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
  // sculpt at a modest work size, then upsample (keeps it quick on phones)
  const f = Math.min(1, 1200 / r.width), w0 = Math.max(2, Math.round(r.width * f)), h0 = Math.max(2, Math.round(r.height * f));
  // a floating header covers the top of the first section: keep the heads below it
  const host = canvas.parentElement, covered = document.body.classList.contains('overlay') && host === host.parentElement.firstElementChild;
  const top = covered ? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--toph')) || 0) * f : 0;
  const { heads, calm } = place(layout, w0, h0, face, top);
  const H1 = new Float32Array(w0 * h0), M1 = new Float32Array(w0 * h0), S1 = new Float32Array(w0 * h0), BM = new Uint8Array(w0 * h0);
  let hs = 1;
  for (const hd of heads) {
    // sculpt only inside this head's box, then add it into the full field
    hs = hd.h / 150;
    const bx = Math.max(0, Math.floor(hd.x - hd.h * 0.75)), by = Math.max(0, Math.floor(hd.y - hd.h * 0.72));
    const bw = Math.min(w0, Math.ceil(hd.x + hd.h * 0.75)) - bx, bh = Math.min(h0, Math.ceil(hd.y + hd.h * 0.78)) - by;
    if (bw < 2 || bh < 2) continue;
    const rl = relief(hd.kind, bw, bh, { s: hs, ox: hd.x - 100 * hs - bx, oy: hd.y - 102 * hs - by });
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = y * bw + x, o = (y + by) * w0 + x + bx;
      H1[o] += rl.H[i]; M1[o] = Math.min(1, M1[o] + rl.M[i]); S1[o] = Math.min(1, S1[o] + rl.S[i]); if (hd.kind === 'bear' && rl.M[i] > 0.35) BM[o] = 1;
    }
  }
  const B1 = light(H1, M1, S1, w0, h0, hs, 0.2);
  // cut the lines in work pixels on a scaled canvas: same look, no upsampling, still crisp (lines are vector fills)
  const sx = W / w0, sy = H / h0;
  const gain = calm ? (x, y) => { const tx = (x - calm.x) / calm.rx, ty = (y - calm.y) / calm.ry; return 1 - calm.a * Math.exp(-(tx * tx + ty * ty) * 1.6); } : null;
  const g = 4.6 * f;
  const opts = { g, disp: heads[0].h * 0.03, tmin: g * 0.08, tmax: g * 0.74, gain, step: 1 };
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = BLUE; ctx.fillRect(0, 0, W, H);
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.fillStyle = CREAM; engrave(ctx, w0, h0, H1, B1, { ...opts, keep: (i) => 1 - BM[i] });
  ctx.fillStyle = ORANGE; engrave(ctx, w0, h0, H1, B1, { ...opts, keep: (i) => BM[i] });
}

// Put an engraved canvas behind a box's content and keep it sized to the box.
export function scene(host, layout = 'pair', { face } = {}) {
  if (!host) return;
  const c = document.createElement('canvas'); c.className = 'ht'; c.setAttribute('aria-hidden', 'true');
  host.prepend(c);
  let last = '', want = '', timer = 0;
  // plain timers, not animation frames: frames (and resize events) pause in hidden or embedded views
  const soon = (fn) => setTimeout(fn, 40);
  const run = () => {
    const r = c.getBoundingClientRect(), key = Math.round(r.width) + 'x' + Math.round(r.height);
    if (r.width < 2 || r.height < 2) { soon(run); return; } // not laid out yet: try again shortly
    if (key === last || key === want) return; want = key;
    // draw just after first paint so text appears instantly; 'last' only counts a finished draw
    setTimeout(() => {
      if (want !== key) return;
      try { paint(c, layout, face); last = key; } catch (e) { console.error('engrave', e); }
      want = '';
    }, 30);
  };
  soon(run); // first draw never waits on the resize debounce
  addEventListener('load', () => { last = ''; run(); }, { once: true }); // fonts/layout may settle after load
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(run, last ? 160 : 0); }).observe(host);
  // Swap the face (bull or bear) in place, e.g. when the launch form changes side.
  return { face(f) { if (f === face) return; face = f; last = ''; want = ''; run(); } };
}
