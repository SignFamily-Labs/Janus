// Janus engraving engine.
// 1. Build a height map of a head from its vector parts (blurred masks summed = a sculpted relief).
// 2. Light it (surface normals, light from the upper left).
// 3. Engrave it: horizontal lines that rise over the relief and thicken where the light hits,
//    the way coin dies and banknotes are cut.
// Pieces: ?piece=bull|bear|janus|banner|pfp&size=N


const BLUE = '#1d22c4', DEEP = '#0f137a', ORANGE = '#e4521f', DEEPOR = '#9e3712', CREAM = '#f3eedb', METAL1 = '#fbf6e4', METAL2 = '#b6aa80';
/* global cnv, layer, relief, light, engrave */

// Lettering around a circle, centred at the top.
function ringText(ctx, text, cx, cy, r, size, color) {
  ctx.save(); ctx.fillStyle = color; ctx.font = `${size}px "Instrument Serif"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const sp = size * 0.32, widths = [...text].map((ch) => ctx.measureText(ch).width + sp), total = widths.reduce((a, b) => a + b, 0);
  let a = -Math.PI / 2 - total / r / 2;
  [...text].forEach((ch, i) => {
    const mid = a + widths[i] / 2 / r;
    ctx.save(); ctx.translate(cx + Math.cos(mid) * r, cy + Math.sin(mid) * r); ctx.rotate(mid + Math.PI / 2); ctx.fillText(ch, 0, 0); ctx.restore();
    a += widths[i] / r;
  });
  ctx.restore();
}

// Guilloche band: overlapping sine rosettes between r0 and r1.
function guilloche(ctx, cx, cy, r0, r1, color, lw) {
  ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = lw;
  const mid = (r0 + r1) / 2, amp = (r1 - r0) / 2 * 0.92;
  for (let k = 0; k < 9; k++) {
    ctx.beginPath();
    for (let t = 0; t <= 1440; t++) {
      const th = (t / 1440) * Math.PI * 2, r = mid + amp * Math.sin(18 * th + (k * Math.PI * 2) / 9) * Math.cos(3 * th + k * 0.4) ;
      const x = cx + Math.cos(th) * r, y = cy + Math.sin(th) * r; t ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.stroke();
  }
  ctx.restore();
}

function beads(ctx, cx, cy, r, n, rad, color) {
  ctx.save(); ctx.fillStyle = color;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rad, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

// A struck coin. kind: bull | bear | janus.
function coin(ctx, S, kind) {
  const cx = S / 2, cy = S / 2, R = S * 0.47;
  const bandCol = kind === 'bear' ? DEEPOR : DEEP;
  const legend = { bull: 'TAVRVS · IANVS BIFRONS · ELYSIVM · MMXXVI · ', bear: 'VRSVS · IANVS BIFRONS · ELYSIVM · MMXXVI · ', janus: 'IANVS BIFRONS · TAVRVS ET VRSVS · MMXXVI · ' }[kind];

  // shadow + milled metal edge
  ctx.save(); ctx.shadowColor = 'rgba(6,8,60,.45)'; ctx.shadowBlur = S * 0.04; ctx.shadowOffsetY = S * 0.018;
  const eg = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R); eg.addColorStop(0, METAL1); eg.addColorStop(0.55, '#e3d9b6'); eg.addColorStop(1, METAL2);
  ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.save(); ctx.strokeStyle = 'rgba(80,70,40,.35)'; ctx.lineWidth = S * 0.0018;
  for (let i = 0; i < 220; i++) { const a = (i / 220) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * R * 0.962, cy + Math.sin(a) * R * 0.962); ctx.lineTo(cx + Math.cos(a) * R * 0.995, cy + Math.sin(a) * R * 0.995); ctx.stroke(); }
  ctx.restore();

  // lettering band
  ctx.fillStyle = bandCol; ctx.beginPath(); ctx.arc(cx, cy, R * 0.955, 0, Math.PI * 2); ctx.fill();
  ringText(ctx, legend, cx, cy, R * 0.885, R * 0.085, CREAM);
  beads(ctx, cx, cy, R * 0.815, 96, R * 0.0085, CREAM);
  // guilloche band
  guilloche(ctx, cx, cy, R * 0.725, R * 0.795, 'rgba(243,238,219,.62)', S * 0.0011);
  ctx.strokeStyle = CREAM; ctx.lineWidth = S * 0.0022; ctx.beginPath(); ctx.arc(cx, cy, R * 0.718, 0, Math.PI * 2); ctx.stroke();

  // field
  const Rf = R * 0.708;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, Rf, 0, Math.PI * 2); ctx.clip();
  if (kind === 'janus') { ctx.fillStyle = BLUE; ctx.fillRect(0, 0, cx, S); ctx.fillStyle = ORANGE; ctx.fillRect(cx, 0, S, S); }
  else { ctx.fillStyle = kind === 'bear' ? ORANGE : BLUE; ctx.fillRect(0, 0, S, S); }

  const s = (Rf * 1.62) / 164, tf = { s, ox: cx - 100 * s, oy: cy - 104 * s };
  let H, B;
  const dome = (i) => { const x = i % S, y = (i / S) | 0, r = Math.hypot(x - cx, y - cy) / Rf; return 0.18 * Math.max(0, 1 - r * r); };
  if (kind === 'janus') {
    const a = relief('bull', S, S, tf), b = relief('bear', S, S, tf);
    H = new Float32Array(S * S); const M = new Float32Array(S * S), Sh = new Float32Array(S * S);
    for (let i = 0; i < H.length; i++) { const L = (i % S) < cx, src = L ? a : b; H[i] = src.H[i] + dome(i); M[i] = src.M[i]; Sh[i] = src.S[i]; }
    B = light(H, M, Sh, S, S, s, 0.17);
  } else {
    const r = relief(kind, S, S, tf); H = r.H; for (let i = 0; i < H.length; i++) H[i] += dome(i);
    B = light(H, r.M, r.S, S, S, s, 0.17);
  }
  ctx.fillStyle = CREAM;
  const g = S / 215;
  engrave(ctx, S, S, H, B, { g, disp: S * 0.0095, tmin: g * 0.08, tmax: g * 0.74, x0: cx - Rf, x1: cx + Rf, y0: cy - Rf - g, y1: cy + Rf });
  ctx.restore();
  if (kind === 'janus') { ctx.strokeStyle = CREAM; ctx.lineWidth = S * 0.004; ctx.beginPath(); ctx.moveTo(cx, cy - Rf); ctx.lineTo(cx, cy + Rf); ctx.stroke(); }

  // light sweep over the whole coin
  const sp = ctx.createRadialGradient(cx - R * 0.45, cy - R * 0.5, 0, cx - R * 0.2, cy - R * 0.2, R * 1.3);
  sp.addColorStop(0, 'rgba(255,255,255,.16)'); sp.addColorStop(0.5, 'rgba(255,255,255,0)'); sp.addColorStop(1, 'rgba(0,0,30,.18)');
  ctx.fillStyle = sp; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
}

// X banner: one continuous engraving across the whole banner, the lines rising over the Bull and the Bear.
async function banner(ctx, W, Hh) {
  const k = W / 1500;
  ctx.fillStyle = BLUE; ctx.fillRect(0, 0, W, Hh);
  // Sculpt and light at 1500 px wide (the scale the recipe is tuned for), then upsample to the output size.
  const W0 = 1500, H0 = 500, hs = 2, up = W / W0;
  const tb = { s: hs, ox: 350 - 100 * hs, oy: 192 - 101 * hs };
  const tr = { s: hs, ox: 1150 - 100 * hs, oy: 192 - 104 * hs };
  const a = relief('bull', W0, H0, tb), b = relief('bear', W0, H0, tr);
  const H1 = new Float32Array(W0 * H0), M1 = new Float32Array(W0 * H0), S1 = new Float32Array(W0 * H0), BM = new Float32Array(W0 * H0);
  for (let i = 0; i < H1.length; i++) { H1[i] = a.H[i] + b.H[i]; M1[i] = Math.min(1, a.M[i] + b.M[i]); S1[i] = Math.min(1, a.S[i] + b.S[i]); BM[i] = b.M[i] > 0.35 ? 1 : 0; }
  const B1 = light(H1, M1, S1, W0, H0, hs, 0.2);
  const sample = (F) => { const o = new Float32Array(W * Hh);
    for (let y = 0; y < Hh; y++) { const fy = Math.min(H0 - 1.001, y / up), y0 = fy | 0, wy = fy - y0;
      for (let x = 0; x < W; x++) { const fx = Math.min(W0 - 1.001, x / up), x0 = fx | 0, wx = fx - x0, i = y0 * W0 + x0;
        o[y * W + x] = (F[i] * (1 - wx) + F[i + 1] * wx) * (1 - wy) + (F[i + W0] * (1 - wx) + F[i + W0 + 1] * wx) * wy; } }
    return o; };
  const H = sample(H1), B = sample(B1), BMs = sample(BM);
  // calm the lines behind the headline and toward the edges
  const gain = (x, y) => {
    const tx = (x - 750 * k) / (300 * k), ty = (y - 235 * k) / (150 * k), calm = Math.exp(-(tx * tx + ty * ty) * 1.4);
    const ex = Math.min(x, W - x) / (90 * k), edge = Math.min(1, ex);
    return (1 - 0.75 * calm) * (0.55 + 0.45 * edge);
  };
  const g = 4.3 * k, opts = { g, disp: 9 * k, tmin: g * 0.07, tmax: g * 0.76, gain, step: Math.max(1, k) };
  // the Bear prints in orange: each line takes its colour from where it is sampled on the sculpture
  const bearAt = (i) => (BMs[i] > 0.5 ? 1 : 0);
  ctx.fillStyle = CREAM; engrave(ctx, W, Hh, H, B, { ...opts, keep: (i) => 1 - bearAt(i) });
  ctx.fillStyle = ORANGE; engrave(ctx, W, Hh, H, B, { ...opts, keep: bearAt });

  // headline
  await document.fonts.load(`${128 * k}px "Instrument Serif"`); await document.fonts.load(`italic ${128 * k}px "Instrument Serif"`); await document.fonts.load(`500 ${15 * k}px "JetBrains Mono"`);
  ctx.save(); ctx.fillStyle = CREAM; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(10,12,90,.85)'; ctx.shadowBlur = 30 * k;
  ctx.font = `${132 * k}px "Instrument Serif"`; const w1 = ctx.measureText('Pick a ').width;
  ctx.font = `italic ${132 * k}px "Instrument Serif"`; const w2 = ctx.measureText('side.').width;
  const x0 = 750 * k - (w1 + w2) / 2;
  ctx.textAlign = 'left'; ctx.font = `${132 * k}px "Instrument Serif"`; ctx.fillText('Pick a ', x0, 262 * k);
  ctx.font = `italic ${132 * k}px "Instrument Serif"`; ctx.fillText('side.', x0 + w1, 262 * k);
  // wordmark: logo + gap + JANUS laid out as one centred group
  ctx.font = `${34 * k}px "Instrument Serif"`; ctx.letterSpacing = `${3 * k}px`; ctx.textAlign = 'left';
  const word = ctx.measureText('JANUS').width - 3 * k, logoS = 40 * k, gapW = 14 * k, gx = 750 * k - (logoS + gapW + word) / 2;
  ctx.shadowBlur = 0;
  ctx.fillText('JANUS', gx + logoS + gapW, 162 * k);
  ctx.shadowBlur = 30 * k; ctx.textAlign = 'center';
  ctx.font = `500 ${15 * k}px "JetBrains Mono"`; ctx.letterSpacing = `${2.2 * k}px`; ctx.fillText('BULL  OR  BEAR  ·  LIVE ON ELYSIUM', 750 * k, 318 * k);
  ctx.restore();
  // the flat split coin (same as the site logo; engraving turns to mush this small)
  const logo = await new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg(janusCoin(), 400)); });
  ctx.drawImage(logo, gx, 162 * k - 34 * k * 0.36 - logoS / 2 - 2 * k, logoS, logoS);
  // dashed baseline rule
  ctx.save(); ctx.strokeStyle = 'rgba(243,238,219,.3)'; ctx.setLineDash([6 * k, 6 * k]); ctx.lineWidth = 1.5 * k; ctx.beginPath(); ctx.moveTo(0, 470 * k); ctx.lineTo(W, 470 * k); ctx.stroke(); ctx.restore();
}

async function main() {
  const q = new URLSearchParams(location.search), piece = q.get('piece') || 'bull', size = +(q.get('size') || 1600);
  await document.fonts.load(`40px "Instrument Serif"`);
  const W = piece === 'banner' ? size : size, Hh = piece === 'banner' ? size / 3 : size;
  const c = document.getElementById('c'); c.width = W; c.height = Hh; c.style.width = W + 'px'; c.style.height = Hh + 'px';
  const ctx = c.getContext('2d');
  if (piece === 'banner') await banner(ctx, W, Hh);
  else if (piece === 'pfp') { ctx.fillStyle = BLUE; ctx.fillRect(0, 0, W, Hh); const m = cnv(W, W); coin(m.getContext('2d'), W, 'janus'); ctx.drawImage(m, W * 0.03, W * 0.03, W * 0.94, W * 0.94); }
  else coin(ctx, W, piece);
  document.title = 'done';
}
main();
