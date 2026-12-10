// Janus art (direction A, Flat), drawn in code: a front-facing Bull and Bear head on a 200x200 grid.
// Each part is a plain path so the same drawing can be shown flat, engraved, or split into the Janus coin.

export const BULL = {
  horns: 'M78,74 C52,74 26,62 18,26 C34,48 54,56 80,58 Z M122,74 C148,74 174,62 182,26 C166,48 146,56 120,58 Z',
  ears: 'M68,78 C52,78 40,86 34,96 C48,100 62,96 70,88 Z M132,78 C148,78 160,86 166,96 C152,100 138,96 130,88 Z',
  head: 'M100,52 C118,52 132,56 136,66 L140,104 C142,130 132,152 122,166 C116,176 84,176 78,166 C68,152 58,130 60,104 L64,66 C68,56 82,52 100,52 Z',
  tuft: 'M84,56 C88,66 94,70 100,72 C106,70 112,66 116,56 C108,60 92,60 84,56 Z',
  muzzle: 'M100,140 C116,140 126,148 126,158 C126,170 114,176 100,176 C86,176 74,170 74,158 C74,148 84,140 100,140 Z',
  eyes: 'M74,104 L92,100 L90,108 C84,110 78,109 74,104 Z M126,104 L108,100 L110,108 C116,110 122,109 126,104 Z',
  brows: 'M70,94 L94,98 L93,93 L72,89 Z M130,94 L106,98 L107,93 L128,89 Z',
  nostrils: 'M88,156 C88,152 94,152 94,158 C94,162 88,162 88,156 Z M112,156 C112,152 106,152 106,158 C106,162 112,162 112,156 Z',
  ridge: 'M100,78 L100,134',
};

export const BEAR = {
  ears: 'M58,30 A24,24 0 1 0 58.1,30 Z M142,30 A24,24 0 1 0 142.1,30 Z',
  earsIn: 'M58,42 A12,12 0 1 0 58.1,42 Z M142,42 A12,12 0 1 0 142.1,42 Z',
  head: 'M100,40 C148,40 172,76 170,112 C168,148 138,174 100,174 C62,174 32,148 30,112 C28,76 52,40 100,40 Z',
  muzzle: 'M100,106 C122,106 136,120 136,136 C136,154 120,166 100,166 C80,166 64,154 64,136 C64,120 78,106 100,106 Z',
  nose: 'M88,118 C88,110 112,110 112,118 C112,126 104,132 100,132 C96,132 88,126 88,118 Z',
  mouth: 'M100,132 L100,144 M100,144 C94,152 84,150 82,144 M100,144 C106,152 116,150 118,144',
  eyes: 'M70,94 C70,88 82,88 84,94 C82,100 72,100 70,94 Z M130,94 C130,88 118,88 116,94 C118,100 128,100 130,94 Z',
  brows: 'M64,82 L88,90 L88,84 L66,77 Z M136,82 L112,90 L112,84 L134,77 Z',
};

const BLUE = '#1d22c4', CREAM = '#f3eedb', ORANGE = '#e4521f';
let uid = 0;

// FLAT: solid shape, features cut out in the ground colour (like the Go Ghost ghost).
export function flat(kind, { fg = CREAM, bg = BLUE } = {}) {
  const P = kind === 'bull' ? BULL : BEAR;
  if (kind === 'bull') return `
    <path d="${P.horns}" fill="${fg}"/><path d="${P.ears}" fill="${fg}"/><path d="${P.head}" fill="${fg}"/>
    <path d="${P.brows}" fill="${bg}"/><path d="${P.eyes}" fill="${bg}"/>
    <path d="${P.muzzle}" fill="${bg}"/><path d="${P.nostrils}" fill="${fg}"/>`;
  return `
    <path d="${P.ears}" fill="${fg}"/><path d="${P.earsIn}" fill="${bg}"/><path d="${P.head}" fill="${fg}"/>
    <path d="${P.brows}" fill="${bg}"/><path d="${P.eyes}" fill="${bg}"/>
    <path d="${P.muzzle}" fill="${bg}"/><path d="${P.nose}" fill="${fg}"/>
    <path d="${P.mouth}" fill="none" stroke="${fg}" stroke-width="4" stroke-linecap="round"/>`;
}

// Coin rim: thick ring plus a dotted inner ring, like a struck coin.
export function rim(fg = CREAM, r = 96) {
  let dots = '';
  for (let i = 0; i < 72; i++) { const t = (i / 72) * Math.PI * 2; dots += `<circle cx="${100 + Math.cos(t) * (r - 9)}" cy="${100 + Math.sin(t) * (r - 9)}" r="1.4" fill="${fg}"/>`; }
  return `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${fg}" stroke-width="3.5"/>${dots}`;
}

// THE JANUS COIN: left half is the Bull, right half is the Bear, on one coin.
export function janusCoin({ bull = BLUE, bear = ORANGE, fg = CREAM } = {}) {
  const L = 'l' + ++uid, R = 'r' + ++uid, draw = flat;
  return `<defs><clipPath id="${L}"><rect width="100" height="200"/></clipPath><clipPath id="${R}"><rect x="100" width="100" height="200"/></clipPath></defs>
    <path d="M100,4 A96,96 0 0 0 100,196 Z" fill="${bull}"/><path d="M100,4 A96,96 0 0 1 100,196 Z" fill="${bear}"/>
    <g clip-path="url(#${L})"><g transform="translate(100 104) scale(.74) translate(-100 -104)">${draw('bull', { fg, bg: bull })}</g></g>
    <g clip-path="url(#${R})"><g transform="translate(100 104) scale(.74) translate(-100 -104)">${draw('bear', { fg, bg: bear })}</g></g>
    <line x1="100" y1="6" x2="100" y2="194" stroke="${fg}" stroke-width="2.5"/>${rim(fg)}`;
}

export const svg = (inner, size = 200, bg = 'none') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="${size}" height="${size}">${bg !== 'none' ? `<rect width="200" height="200" fill="${bg}"/>` : ''}${inner}</svg>`;

// A struck side coin: coloured disc, cream head, dotted rim.
export function sideCoin(side, { fg = CREAM } = {}) {
  const bg = side === 'bear' ? ORANGE : BLUE;
  return `<circle cx="100" cy="100" r="96" fill="${bg}"/><g transform="translate(100 104) scale(.7) translate(-100 -104)">${flat(side === 'bear' ? 'bear' : 'bull', { fg, bg })}</g>${rim(fg)}`;
}
