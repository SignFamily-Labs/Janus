// Engraved scanline halftone: draws a grayscale scene, then re-prints it as horizontal cream lines on ultramarine,
// thicker where the scene is lighter. If site/img/hero.jpg exists it is used as the scene; otherwise two Janus coins.
const BLUE = '#1d22c4', CREAM = '#f3eedb';

// A high-contrast grayscale coin face (no colour: the halftone supplies it).
function monoCoin(side) {
  const bull = side === 'bull';
  let ticks = '';
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    ticks += `M${(200 + Math.cos(a) * 186).toFixed(1)} ${(200 + Math.sin(a) * 186).toFixed(1)}L${(200 + Math.cos(a) * 199).toFixed(1)} ${(200 + Math.sin(a) * 199).toFixed(1)}`;
  }
  const tri = bull ? 'M200 92 L292 252 H108 Z' : 'M200 308 L292 148 H108 Z';
  const tri2 = bull ? 'M200 132 L258 232 H142 Z' : 'M200 268 L258 168 H142 Z';
  const ring = bull ? 'IANVS · BIFRONS · TAVRVS · ELYSIVM · MMXXVI ·' : 'IANVS · BIFRONS · VRSVS · ELYSIVM · MMXXVI ·';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
<defs>
<radialGradient id="f" cx="34%" cy="28%" r="85%"><stop offset="0" stop-color="#9a9a9a"/><stop offset=".55" stop-color="#4a4a4a"/><stop offset="1" stop-color="#151515"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#bdbdbd"/><stop offset="1" stop-color="#444"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8e8e8"/><stop offset="1" stop-color="#7a7a7a"/></linearGradient>
<path id="p" d="M200 200 m-150 0 a150 150 0 1 1 300 0 a150 150 0 1 1 -300 0"/>
</defs>
<circle cx="200" cy="200" r="200" fill="url(#r)"/>
<path d="${ticks}" stroke="#2a2a2a" stroke-width="3"/>
<circle cx="200" cy="200" r="182" fill="url(#f)" stroke="#ddd" stroke-width="4"/>
<circle cx="200" cy="200" r="170" fill="none" stroke="#bbb" stroke-width="1.5"/>
<text font-family="Times New Roman,serif" font-size="22" letter-spacing="6" fill="#f2f2f2"><textPath href="#p" textLength="930" lengthAdjust="spacing">${ring}</textPath></text>
<circle cx="200" cy="200" r="128" fill="none" stroke="#cfcfcf" stroke-width="2"/>
<path d="${tri}" fill="url(#g)" stroke="#fff" stroke-width="6" stroke-linejoin="round"/>
<path d="${tri2}" fill="#3a3a3a" stroke="#eee" stroke-width="3" stroke-linejoin="round"/>
</svg>`;
}

const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
const svgImg = (svg) => loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
let coins = null;
const getCoins = () => (coins ??= Promise.all([svgImg(monoCoin('bull')), svgImg(monoCoin('bear'))]));
// Real art, set in site.json → "art": { "bull", "bear", "janus" } (paths under site/, empty = not yet).
// bull + bear fill the hero, facing each other; janus fills page heads and the closing band.
let artP;
const getArt = () => (artP ??= fetch('site.json').then((r) => r.json()).then(async (cfg) => {
  const a = cfg.art ?? {}, out = {};
  await Promise.all(['bull', 'bear', 'janus'].map(async (k) => { if (a[k]) out[k] = await loadImg(a[k]).catch(() => null); }));
  return out;
}).catch(() => ({})));

// Draw an image into a box, cover-fit, grayscale; mirror flips it horizontally.
function cover(ctx, img, x, y, w, h, { mirror = false, alpha = 1, anchor = 0.5 } = {}) {
  const s = Math.max(w / img.width, h / img.height), dw = img.width * s, dh = img.height * s;
  ctx.save(); ctx.globalAlpha = alpha; ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.filter = 'grayscale(1) contrast(1.2)';
  if (mirror) { ctx.translate(x + w, 0); ctx.scale(-1, 1); x = 0; }
  ctx.drawImage(img, x + (w - dw) * anchor, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

// Scene layouts. Each paints grayscale into ctx (w x h).
async function paintScene(ctx, w, h, layout) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  // a faint ground so the field is not dead flat, kept low so it never reads as TV static
  const g = ctx.createRadialGradient(w / 2, h * 0.1, 0, w / 2, h * 0.1, Math.max(w, h) * 0.6);
  g.addColorStop(0, 'rgba(255,255,255,.13)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

  const art = await getArt();
  if (layout === 'pair' && art.bull && art.bear) {
    const half = w < 700 ? w * 0.55 : w * 0.42;
    cover(ctx, art.bull, 0, 0, half, h * 0.8, { anchor: 0 });
    cover(ctx, art.bear, w - half, 0, half, h * 0.8, { anchor: 1 });
    return;
  }
  if (art.janus && layout !== 'pair') {
    if (layout === 'right') cover(ctx, art.janus, w * 0.5, 0, w * 0.5, h, { anchor: 1 });
    else cover(ctx, art.janus, w * 0.2, 0, w * 0.6, h, { alpha: 0.9 });
    return;
  }

  // Placeholder until art exists: two whole coins, never cropped into half-triangles.
  const [bull, bear] = await getCoins();
  const put = (img, cx, cy, r, rot, a = 0.55) => { ctx.save(); ctx.globalAlpha = a; ctx.translate(cx, cy); ctx.rotate(rot); ctx.drawImage(img, -r, -r, r * 2, r * 2); ctx.restore(); };
  if (layout === 'pair') {
    if (w < 700) { const r = w * 0.2; put(bull, w * 0.24, h * 0.13, r, -0.12, 0.45); put(bear, w * 0.76, h * 0.13, r, 0.12, 0.45); }
    else { const r = Math.min(h * 0.24, w * 0.12); put(bull, w * 0.17, h * 0.3, r, -0.12); put(bear, w * 0.83, h * 0.3, r, 0.12); }
  } else if (layout === 'right') {
    put(bull, w * 0.82, h * 0.5, Math.min(h * 0.42, 190), -0.12);
  } else if (layout === 'center') {
    const r = Math.min(h * 0.3, w * 0.13);
    put(bull, w * 0.16, h * 0.5, r, -0.12, 0.45); put(bear, w * 0.84, h * 0.5, r, 0.12, 0.45);
  } else if (layout === 'strip') {
    put(bull, w * 0.12, h * 0.6, h * 0.45, -0.12, 0.4); put(bear, w * 0.88, h * 0.6, h * 0.45, 0.12, 0.4);
  }
}

// Re-print a grayscale scene as scanlines.
function print(ctx, src, w, h, dpr, gap) {
  const step = 2;
  const cols = Math.ceil(w / step), rows = Math.ceil(h / gap);
  const s = document.createElement('canvas'); s.width = cols; s.height = rows;
  const sc = s.getContext('2d', { willReadFrequently: true });
  sc.drawImage(src, 0, 0, cols, rows);
  const px = sc.getImageData(0, 0, cols, rows).data;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = BLUE; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = CREAM;
  for (let y = 0; y < rows; y++) {
    const cy = y * gap + gap / 2;
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;
      let L = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
      L = L + (Math.random() - 0.5) * 0.08; // printed grain
      if (L < 0.06) continue;
      const t = Math.min(gap * 0.92, gap * Math.pow(L, 1.15));
      ctx.fillRect(x * step, cy - t / 2, step + 0.35, t);
    }
  }
}

// Attach a halftone to a host element. layout: 'pair' | 'right' | 'center' | 'strip'.
export function halftone(host, layout = 'pair', { gap = 5 } = {}) {
  if (!host) return;
  const cv = document.createElement('canvas'); cv.className = 'ht'; cv.setAttribute('aria-hidden', 'true');
  host.prepend(cv);
  let busy = false, lastW = 0;
  const draw = async () => {
    const w = Math.round(cv.clientWidth), h = Math.round(cv.clientHeight);
    if (!w || !h || busy || w === lastW) return;
    busy = true; lastW = w;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = w * dpr; cv.height = h * dpr;
    const scene = document.createElement('canvas'); scene.width = w; scene.height = h;
    await paintScene(scene.getContext('2d'), w, h, layout);
    print(cv.getContext('2d'), scene, w, h, dpr, gap);
    busy = false;
  };
  draw();
  let t; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(draw, 150); }).observe(cv);
}
