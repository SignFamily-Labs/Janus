// The Janus coin: an engraved two-faced coin drawn in SVG, with a real edge so it reads as an object when it turns.
// Bull face: TAVRVS (bull), Bear face: VRSVS (bear). Static markup only, no user content.

let uid = 0;
function face(side) {
  const bull = side === 'bull';
  const c = bull ? '#26b5a2' : '#f0603a';
  const id = side + (++uid);
  const word = bull ? 'TAVRVS' : 'VRSVS';
  const ring = bull ? '· IANVS BIFRONS · ELYSIVM · MMXXVI · TAVRVS ' : '· IANVS BIFRONS · ELYSIVM · MMXXVI · VRSVS ';
  let ticks = '';
  for (let i = 0; i < 132; i++) {
    const a = (i / 132) * Math.PI * 2, x1 = 200 + Math.cos(a) * 191, y1 = 200 + Math.sin(a) * 191, x2 = 200 + Math.cos(a) * 199, y2 = 200 + Math.sin(a) * 199;
    ticks += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  // Up chevron stack for the Bull, down for the Bear.
  const glyph = bull
    ? `<path d="M200 118 L268 236 H132 Z" fill="url(#gl-${id})" stroke="${c}" stroke-width="3" stroke-linejoin="round"/><path d="M200 146 L246 224 H154 Z" fill="none" stroke="${c}" stroke-opacity=".55" stroke-width="1.4" stroke-linejoin="round"/>`
    : `<path d="M200 282 L268 164 H132 Z" fill="url(#gl-${id})" stroke="${c}" stroke-width="3" stroke-linejoin="round"/><path d="M200 254 L246 176 H154 Z" fill="none" stroke="${c}" stroke-opacity=".55" stroke-width="1.4" stroke-linejoin="round"/>`;
  const wordY = bull ? 270 : 142;
  return `<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<defs>
  <radialGradient id="fd-${id}" cx="38%" cy="30%" r="80%"><stop offset="0" stop-color="#3a3122"/><stop offset=".55" stop-color="#1b1712"/><stop offset="1" stop-color="#0c0b09"/></radialGradient>
  <linearGradient id="rm-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f1d892"/><stop offset=".45" stop-color="#b8924a"/><stop offset="1" stop-color="#6e5527"/></linearGradient>
  <linearGradient id="gl-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".34"/><stop offset="1" stop-color="${c}" stop-opacity=".06"/></linearGradient>
  <linearGradient id="sh-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".10"/><stop offset=".4" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <path id="tp-${id}" d="M200 200 m-157 0 a157 157 0 1 1 314 0 a157 157 0 1 1 -314 0"/>
</defs>
<circle cx="200" cy="200" r="200" fill="url(#rm-${id})"/>
<path d="${ticks}" stroke="#4d3c1c" stroke-width="2"/>
<circle cx="200" cy="200" r="188" fill="url(#fd-${id})" stroke="url(#rm-${id})" stroke-width="3"/>
<circle cx="200" cy="200" r="176" fill="none" stroke="#c9a961" stroke-opacity=".45" stroke-width="1"/>
<text font-family="Iowan Old Style,Palatino,Georgia,serif" font-size="17" letter-spacing="5.2" fill="#d9bd78"><textPath href="#tp-${id}" textLength="972" lengthAdjust="spacing">${ring}</textPath></text>
<circle cx="200" cy="200" r="138" fill="none" stroke="#c9a961" stroke-opacity=".55" stroke-width="1"/>
<circle cx="200" cy="200" r="132" fill="none" stroke="#c9a961" stroke-opacity=".2" stroke-width="6" stroke-dasharray="1 5"/>
${glyph}
<text x="200" y="${wordY}" text-anchor="middle" font-family="Iowan Old Style,Palatino,Georgia,serif" font-size="20" letter-spacing="8" fill="#ece5d6" fill-opacity=".85">${word}</text>
<circle cx="200" cy="200" r="188" fill="url(#sh-${id})"/>
</svg>`;
}

const tpl = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

// A flat coin face as an SVG element, for page heads, side cards and badges.
export const coinFace = (side) => tpl(face(side === 'bear' ? 'bear' : 'bull'));

// Returns a 3D coin element. Call coin.spin(target) with 'bull', 'bear' or null (free spin).
export function janusCoin() {
  const root = document.createElement('div'); root.className = 'coin3d';
  const disc = document.createElement('div'); disc.className = 'disc';
  for (let z = -6; z <= 6; z += 1) { const e = document.createElement('i'); e.className = 'edge'; e.style.transform = `translateZ(${z}px)`; disc.append(e); }
  const front = document.createElement('div'); front.className = 'f front'; front.append(tpl(face('bull')));
  const back = document.createElement('div'); back.className = 'f back'; back.append(tpl(face('bear')));
  disc.append(front, back);
  const shadow = document.createElement('div'); shadow.className = 'shadow';
  root.append(disc, shadow);

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let angle = 0, tilt = 0, tiltTarget = 0, target = null, last = performance.now();
  const frame = (t) => {
    const dt = Math.min(64, t - last); last = t;
    if (target == null) angle += dt * 0.024; // about 15 degrees a second
    else {
      const base = target === 'bear' ? 180 : 0;
      const goal = Math.round((angle - base) / 360) * 360 + base;
      angle += (goal - angle) * Math.min(1, dt * 0.008);
    }
    tilt += (tiltTarget - tilt) * Math.min(1, dt * 0.006);
    disc.style.transform = `rotateX(${tilt.toFixed(2)}deg) rotateY(${angle.toFixed(2)}deg)`;
    requestAnimationFrame(frame);
  };
  if (!still) requestAnimationFrame(frame);
  root.spin = (side) => { target = side; if (still) disc.style.transform = `rotateY(${side === 'bear' ? 180 : 0}deg)`; };
  root.tilt = (deg) => { tiltTarget = deg; };
  return root;
}
