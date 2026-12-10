// Janus engraving core, shared by the site (js/engrave.js) and the art renderer (art/engine).
// 1. Build a height map of a head from its vector parts (blurred masks summed = a sculpted relief).
// 2. Light it (surface normals, light from the upper left).
// 3. Engrave it: horizontal lines that rise over the relief and thicken where the light hits.
import { BULL, BEAR } from './marks.js';

export const cnv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// One blurred mask layer of some paths, as floats 0..1.
export function layer(w, h, tf, paths, blurPx, stroke = 0) {
  const c = cnv(w, h), x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  x.setTransform(tf.s, 0, 0, tf.s, tf.ox, tf.oy);
  x.fillStyle = x.strokeStyle = '#fff'; x.lineCap = x.lineJoin = 'round';
  for (const d of paths) { const p = new Path2D(d); if (stroke) { x.lineWidth = stroke; x.stroke(p); } else x.fill(p); }
  x.setTransform(1, 0, 0, 1, 0, 0);
  const d = x.getImageData(0, 0, w, h).data;
  if (blurPx <= 0.3) { const f = new Float32Array(w * h); for (let i = 0; i < f.length; i++) f[i] = d[i * 4] / 255; return f; }
  // Own blur (Chrome's canvas filter is unreliable headless): downsample, 3 box passes (~gaussian), bilinear upsample.
  const k = Math.max(1, Math.floor(blurPx / 6)), sw = Math.ceil(w / k), sh = Math.ceil(h / k);
  let a = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) a[((y / k) | 0) * sw + ((xx / k) | 0)] += d[(y * w + xx) * 4] / 255 / (k * k);
  const r = Math.max(1, Math.round(blurPx / k / 1.73));
  let t = new Float32Array(sw * sh);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < sh; y++) { let acc = 0; const row = y * sw;
      for (let i = -r; i <= r; i++) acc += a[row + Math.min(sw - 1, Math.max(0, i))];
      for (let xx = 0; xx < sw; xx++) { t[row + xx] = acc / (2 * r + 1); acc += a[row + Math.min(sw - 1, xx + r + 1)] - a[row + Math.max(0, xx - r)]; } }
    for (let xx = 0; xx < sw; xx++) { let acc = 0;
      for (let i = -r; i <= r; i++) acc += t[Math.min(sh - 1, Math.max(0, i)) * sw + xx];
      for (let y = 0; y < sh; y++) { a[y * sw + xx] = acc / (2 * r + 1); acc += t[Math.min(sh - 1, y + r + 1) * sw + xx] - t[Math.max(0, y - r) * sw + xx]; } }
  }
  const f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const fy = Math.min(sh - 1.001, Math.max(0, y / k - 0.5)), y0 = fy | 0, wy = fy - y0;
    for (let xx = 0; xx < w; xx++) { const fx = Math.min(sw - 1.001, Math.max(0, xx / k - 0.5)), x0 = fx | 0, wx = fx - x0, i = y0 * sw + x0;
      f[y * w + xx] = (a[i] * (1 - wx) + a[i + 1] * wx) * (1 - wy) + (a[i + sw] * (1 - wx) + a[i + sw + 1] * wx) * wy; } }
  return f;
}

// Eye glints (not in the flat marks): a small raised bead in each eye so the face reads awake.
const ring = (x, y, r) => `M${x - r},${y} a${r},${r} 0 1 0 ${2 * r},0 a${r},${r} 0 1 0 ${-2 * r},0 Z`;
const GLINT = { bull: ring(84, 104.5, 2.6) + ring(116, 104.5, 2.6), bear: ring(77.5, 94, 2.8) + ring(122.5, 94, 2.8) };

// Sculpt recipes: [parts, blur in grid units, weight, stroke width in grid units]
const RECIPE = {
  bull: {
    mask: ['head', 'ears', 'horns', 'muzzle'],
    parts: [
      ['head', 2.5, 0.30], ['head', 8, 0.42], ['head', 20, 0.55],
      ['ears', 2.5, 0.45], ['ears', 7, 0.30],
      ['horns', 1.6, 0.45], ['horns', 4.5, 0.55],
      ['tuft', 2, 0.28],
      ['muzzle', 2.5, 0.30], ['muzzle', 8, 0.30],
      ['ridge', 3, 0.14, 7],
      ['brows', 1.8, 0.38],
      ['eyes', 1.4, -0.95],
      ['nostrils', 1.4, -0.70],
      ['glint', 1.3, 0.42],
    ],
  },
  bear: {
    mask: ['head', 'ears'],
    parts: [
      ['head', 2.5, 0.30], ['head', 10, 0.42], ['head', 24, 0.55],
      ['ears', 2.5, 0.38], ['ears', 8, 0.35],
      ['earsIn', 2.4, -0.45],
      ['muzzle', 2.5, 0.28], ['muzzle', 9, 0.36],
      ['nose', 1.8, 0.42],
      ['mouth', 1.4, -0.38, 4],
      ['brows', 1.8, 0.32],
      ['eyes', 1.4, -0.95],
      ['glint', 1.3, 0.42],
    ],
  },
};

// Relief of one animal: height H, inside-mask M, and a soft cast shadow S (down-right).
export function relief(kind, w, h, tf) {
  const P = kind === 'bull' ? BULL : BEAR, R = RECIPE[kind], H = new Float32Array(w * h);
  for (const [k, b, wt, st] of R.parts) {
    const f = layer(w, h, tf, [k === 'glint' ? GLINT[kind] : P[k]], b * tf.s, st ? st * tf.s : 0);
    for (let i = 0; i < H.length; i++) H[i] += f[i] * wt;
  }
  const maskPaths = R.mask.map((k) => P[k]);
  const M = layer(w, h, tf, maskPaths, 0.6 * tf.s);
  const sh = { s: tf.s, ox: tf.ox + 5 * tf.s, oy: tf.oy + 7 * tf.s };
  const S = layer(w, h, sh, maskPaths, 7 * tf.s);
  return { H, M, S, maskPaths };
}

// Brightness from the relief: Lambert light from the upper left, plus a little height glow.
export function light(H, M, S, w, h, s, base = 0.26) {
  const B = new Float32Array(w * h), L = [-0.5, -0.62, 0.6], ln = Math.hypot(...L);
  const lx = L[0] / ln, ly = L[1] / ln, lz = L[2] / ln, k = 9 * s; // slope gain scales with pixels per grid unit
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const nx = -(H[i + 1] - H[i - 1]) * k, ny = -(H[i + w] - H[i - w]) * k, nn = Math.hypot(nx, ny, 1);
    const lam = (nx * lx + ny * ly + lz) / nn;
    const lit = 0.52 + (lam - lz) * 2.1 + H[i] * 0.16;
    const field = base - S[i] * 0.16;
    const m = M[i];
    B[i] = Math.max(0, Math.min(1, lit * m + field * (1 - m)));
  }
  return B;
}

// Engrave: lines every g px, rising by H*disp, thickness from brightness.
export function engrave(ctx, w, h, H, B, { g, disp, tmin, tmax, x0 = 0, x1 = w, y0 = 0, y1 = h, gain = null, step = 2, keep = null }) {
  const n = Math.floor((x1 - x0) / step) + 1, prev = new Float32Array(n).fill(-1e9), gapMin = g * 0.14;
  for (let yl = y0 + g / 2; yl < y1 + disp; yl += g) {
    const top = [], bot = [];
    let j = 0;
    for (let x = x0; x <= x1; x += step, j++) {
      const yi = Math.max(0, Math.min(h - 1, Math.round(yl))), xi = Math.max(0, Math.min(w - 1, Math.round(x))), i = yi * w + xi;
      let b = B[i]; if (gain) b *= gain(x, yl);
      const t = (tmin + (tmax - tmin) * Math.pow(b, 1.15)) * (keep ? keep(i) : 1), yc = yl - H[i] * disp;
      // a line that would rise over the one above tucks behind it, like a fold in a real engraving
      let tp = yc - t / 2, bt = yc + t / 2;
      if (tp < prev[j] + gapMin) tp = prev[j] + gapMin;
      if (bt < tp) bt = tp;
      prev[j] = Math.max(prev[j], bt);
      top.push(x, tp); bot.push(x, bt);
    }
    ctx.beginPath(); ctx.moveTo(top[0], top[1]);
    for (let q = 2; q < top.length; q += 2) ctx.lineTo(top[q], top[q + 1]);
    for (let q = bot.length - 2; q >= 0; q -= 2) ctx.lineTo(bot[q], bot[q + 1]);
    ctx.closePath(); ctx.fill();
  }
}

