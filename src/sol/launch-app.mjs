// Janus on Solana: the launch page. Bundled to site/app/launch.js.
import { page } from './page.mjs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { h } from '../../site/js/common.js';
import { coinFace } from '../../site/js/coin-mark.js';
import { SOCIAL_ICONS } from '../../site/js/social-icons.js';
import { cleanSocial } from '../launch-lib.mjs';
import xs from './xstocks.json' with { type: 'json' };
import { buildMetadata, quoteFor, SIDE_LABEL, solRefusal, dbcFeeShares } from './sol-lib.mjs';
import { janusCoins, coinHref, sideBadge, fmtPct } from './board.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';

const $ = (id) => document.getElementById(id);
const st = { cfg: null, side: new URLSearchParams(location.search).get('side'), image: null, pair: 'SOL', busy: false, need: [] };

const log = (msg, kind = '') => { const s = $('status'); s.className = 'status ' + kind; s.replaceChildren(...[].concat(msg)); };

init().catch((e) => { console.error(e); log('Could not load the Solana preview. Reload to try again.', 'bad'); });

async function init() {
  page('/launch', log);
  st.cfg = await fetch('/sol.json').then((r) => r.json());
  st.conn = new Connection(st.cfg.rpc, 'confirmed');
  st.client = new DynamicBondingCurveClient(st.conn, 'confirmed');
  $('netflag').textContent = st.cfg.net === 'devnet' ? 'Solana devnet preview' : 'Solana';
  for (const s of ['bull', 'bear']) $('side-' + s).addEventListener('click', () => { st.side = s; refresh(); });
  for (const f of document.querySelectorAll('.sidecard .face')) f.append(coinFace(f.dataset.face));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = SOCIAL_ICONS[el.dataset.icon] ?? '';
  for (const id of ['name', 'symbol', 'desc', 'risk', ...SOCIALS.map((k) => 'soc-' + k)]) $(id).addEventListener('input', refresh);
  $('image').addEventListener('change', (e) => { st.image = e.target.files[0] ?? null; refresh(); });
  $('launch').addEventListener('click', onLaunch);
  renderPairs();
  const sh = dbcFeeShares(), fee = (st.cfg.feeBps ?? 100) / 100;
  $('pv-fee').textContent = fee + '%';
  $('pv-share').textContent = +(fee * 0.8 * sh.creatorPct / 100).toFixed(3) + '% of volume';
  $('list-k').textContent = st.cfg.net === 'devnet' ? 'Latest Janus coins on devnet' : 'Latest Janus coins';
  st.client.state.getPoolConfig(new PublicKey(st.cfg.configs.SOL)).then((c) => { $('pv-grad').textContent = '≈ ' + Math.round(Number(c.migrationQuoteThreshold) / 1e9) + ' SOL raised'; }).catch(() => { $('pv-grad').textContent = 'When the curve fills'; });
  window.addEventListener('janus:solwallet', refresh);
  await solWallet.restore();
  refresh();
  loadList();
}

// Pairs: SOL and USDC, then every xStock Meteora allows, most traded first. A pair is live once it has a config.
const STOCKS = xs.stocks.slice(0, 24).map(([sym, name]) => ({ key: sym, name: name.replace(/ (Inc|Corp|Corporation)\.?$/, '') }));
function renderPairs() {
  const live = (k) => !!st.cfg.configs[k];
  const chip = (key, label, code) => h('button', { type: 'button', class: 'chip', 'data-key': key, disabled: !live(key) || null, title: live(key) ? null : 'Opens with the mainnet launch', 'aria-pressed': String(key === st.pair), onclick: () => { st.pair = key; refresh(); } }, label, code ? h('small', { text: code }) : null);
  const group = (k, items) => h('div', { class: 'pgroup' }, h('span', { class: 'pgroup-k', text: k }), h('div', { class: 'chips' }, ...items));
  $('pairs').replaceChildren(
    group('Crypto', [chip('SOL', 'SOL'), chip('USDC', 'USDC')]),
    group('Stocks', [...STOCKS.map((s) => chip(s.key, s.name, s.key)), h('span', { class: 'chip ghost', text: `+${xs.stocks.length - STOCKS.length} more xStocks` })]));
  $('pairnote').textContent = st.cfg.net === 'devnet'
    ? `Devnet pairs with SOL only. At mainnet: SOL, USDC and xStocks. Meteora accepts all ${xs.stocks.length} xStocks, so more open on request.`
    : 'Stock pairs follow US market hours on their own markets, and the issuer can pause a stock token.';
}

const SOCIALS = ['twitter', 'telegram', 'website', 'discord'];
const SOC_LABEL = { twitter: 'X', telegram: 'Telegram', website: 'Website', discord: 'Discord' };
function readSocials() {
  const links = {}, bad = [];
  for (const k of SOCIALS) {
    const el = $('soc-' + k);
    try { links[k] = cleanSocial(k, el.value); el.removeAttribute('aria-invalid'); el.title = ''; }
    catch (e) { links[k] = ''; bad.push(e.message); el.setAttribute('aria-invalid', 'true'); el.title = e.message; }
  }
  return { links, bad };
}

let imgUrl = null, imgFor = null;
function refresh() {
  for (const s of ['bull', 'bear']) $('side-' + s).setAttribute('aria-pressed', String(st.side === s));
  for (const b of $('pairs').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.key === st.pair));
  if (st.image !== imgFor) { if (imgUrl) URL.revokeObjectURL(imgUrl); imgUrl = st.image ? URL.createObjectURL(st.image) : null; imgFor = st.image; }
  const nm = $('name').value.trim(), sy = $('symbol').value.trim().replace(/^\$/, '').toUpperCase();
  for (const id of ['pv-av', 'drop-av']) { const a = $(id); a.replaceChildren(); if (imgUrl) a.append(h('img', { src: imgUrl, alt: '' })); else a.textContent = id === 'pv-av' ? (sy || '?').slice(0, 2) : '+'; }
  $('pv-name').textContent = nm || 'Your coin'; $('pv-sym').textContent = '$' + (sy || 'SYMBOL');
  $('pv-side').replaceChildren(st.side ? sideBadge(st.side) : '');
  if (st.side && $('pcard').dataset.side !== st.side) { $('pcard').dataset.side = st.side; $('pface').replaceChildren(coinFace(st.side)); }
  $('pv-pair').textContent = quoteFor(st.cfg.net, st.pair)?.name ?? st.pair;
  const soc = readSocials();
  $('socnote').textContent = soc.bad.join('. ');
  $('pv-links').replaceChildren(...SOCIALS.filter((k) => soc.links[k]).map((k) => h('span', { class: 'pv-link', text: SOC_LABEL[k] })));
  st.links = soc.links;
  const need = [], at = [];
  const miss = (label, id) => { need.push(label); at.push(id); };
  if (!st.side) miss('pick a side', 'side-bull');
  if (!$('name').value.trim()) miss('a name', 'name');
  if (!$('symbol').value.trim()) miss('a symbol', 'symbol');
  if (!st.image) miss('an image', 'image');
  if (st.image && st.image.size > 2 * 1024 * 1024) miss('a smaller image (2 MB max)', 'image');
  if (soc.bad.length) miss('fix the links', 'soc-' + SOCIALS.find((k) => $('soc-' + k).getAttribute('aria-invalid') === 'true'));
  if (!$('risk').checked) miss('tick the risk note', 'risk');
  st.need = at;
  const b = $('launch');
  b.disabled = st.busy;
  b.textContent = need.length || solWallet.account ? 'Launch coin' : 'Connect wallet to launch';
  $('need').textContent = need.length ? 'Still needed: ' + need.join(', ') + (solWallet.account ? '.' : ', then connect a Solana wallet.') : solWallet.account ? `Ready. ${solWallet.name} will ask you to approve.` : 'Everything is filled in. Connect a Solana wallet to launch.';
}

const connect = () => solConnect(log).then(refresh);

async function onLaunch() {
  if (st.need.length) {
    const el = $(st.need[0]); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    (el.matches('input,textarea,button') ? el : el.querySelector('button,input') ?? el).focus({ preventScroll: true });
    return;
  }
  if (!solWallet.account) return connect();
  st.busy = true; refresh(); $('success').replaceChildren();
  try {
    log('Uploading the image and details…');
    const image = await toDataUrl(st.image);
    const meta = buildMetadata({ name: $('name').value, symbol: $('symbol').value, description: $('desc').value, image: 'pending', side: st.side, socials: st.links });
    const up = await fetch(st.cfg.upload, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image, meta }) });
    if (!up.ok) throw new Error((await up.json().catch(() => null))?.error ?? 'The upload failed. Try again.');
    const { uri } = await up.json();

    log(`Building the launch. ${solWallet.name} will ask you to approve…`);
    const config = new PublicKey(st.cfg.configs[st.pair]);
    const mint = Keypair.generate();
    const owner = new PublicKey(solWallet.account);
    const tx = await st.client.creator.createPool({ baseMint: mint.publicKey, config, name: meta.name, symbol: meta.symbol, uri, payer: owner, poolCreator: owner });
    tx.feePayer = owner;
    const { blockhash, lastValidBlockHeight } = await st.conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.partialSign(mint);
    const [signed] = await solWallet.signAll([tx]);
    log('Sending…');
    const sig = await st.conn.sendRawTransaction(signed.serialize(), { skipPreflight: false });
    await st.conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    const pool = deriveDbcPoolAddress(NATIVE_MINT, mint.publicKey, config);
    log('Launched.', 'ok');
    const ex = (kind, id) => `${st.cfg.explorer}/${kind}/${id}${st.cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;
    $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: `$${meta.symbol} is live` }),
      h('p', { class: 'note', text: `${SIDE_LABEL[st.side]} side · mint ${mint.publicKey.toBase58()}` }),
      h('div', { class: 'acts' }, h('a', { class: 'btn primary', href: '/coin?pool=' + pool.toBase58(), text: 'Open coin page' }), h('a', { class: 'btn', href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View transaction ↗' }), h('a', { class: 'btn', href: ex('address', pool.toBase58()), target: '_blank', rel: 'noopener', text: 'View pool ↗' }))));
    loadList(true);
  } catch (e) {
    console.error(e);
    const known = /Image|Name|Symbol|side|upload/i.test(e.message);
    log(known ? e.message : solRefusal(e).replace('trade', 'launch').replace('Nothing was traded', 'Nothing was launched'), 'bad');
  } finally { st.busy = false; refresh(); }
}

const toDataUrl = (file) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });

async function loadList(fresh = false) {
  const box = $('list');
  try {
    const rows = await janusCoins({ fresh });
    if (!rows.length) { box.replaceChildren(h('p', { class: 'note', text: 'No Janus coins yet. Launch the first.' })); return; }
    box.replaceChildren(...rows.slice(0, 12).map((r) => h('a', { class: 'crow', href: coinHref(r), style: 'padding:10px 0;border-bottom:1px dashed var(--line2);display:flex;justify-content:space-between;gap:10px;align-items:center;color:inherit;text-decoration:none' },
      h('span', { style: 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, h('b', { text: r.name }), ' ', h('small', { class: 'mono', text: '$' + r.symbol })),
      h('span', { style: 'display:flex;gap:8px;align-items:center;flex:none' }, sideBadge(r.side), h('small', { class: 'mono', text: fmtPct(r.progress) })))));
  } catch (e) { console.error(e); box.replaceChildren(h('p', { class: 'note', text: 'Could not load coins right now.' })); }
}
