// Janus on Solana: launch page (devnet preview). Bundled to site/sol.bundle.js.
import './buffer-shim.mjs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { mountChrome, h } from '../../site/js/common.js';
import { buildMetadata, parseSide, quoteFor, walletLinks, SIDE_LABEL } from './sol-lib.mjs';
import { solWallet } from './wallet.mjs';

const $ = (id) => document.getElementById(id);
const METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const st = { cfg: null, side: new URLSearchParams(location.search).get('side'), image: null, pair: 'SOL', busy: false, need: [] };

const log = (msg, kind = '') => { const s = $('status'); s.className = 'status ' + kind; s.replaceChildren(...[].concat(msg)); };

init().catch((e) => { console.error(e); log('Could not load the Solana preview. Reload to try again.', 'bad'); });

async function init() {
  mountChrome('/launch');
  st.cfg = await fetch('/sol.json').then((r) => r.json());
  st.conn = new Connection(st.cfg.rpc, 'confirmed');
  st.client = new DynamicBondingCurveClient(st.conn, 'confirmed');
  $('netflag').textContent = st.cfg.net === 'devnet' ? 'Solana devnet preview' : 'Solana';
  for (const s of ['bull', 'bear']) $('side-' + s).addEventListener('click', () => { st.side = s; refresh(); });
  for (const id of ['name', 'symbol', 'desc', 'risk']) $(id).addEventListener('input', refresh);
  $('image').addEventListener('change', (e) => { st.image = e.target.files[0] ?? null; refresh(); });
  $('launch').addEventListener('click', onLaunch);
  const pairs = Object.keys(st.cfg.configs).map((k) => quoteFor(st.cfg.net, k)).filter(Boolean);
  $('pairs').replaceChildren(...pairs.map((q) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(q.key === st.pair), text: q.name, onclick: () => { st.pair = q.key; refresh(); } })));
  $('pairnote').textContent = st.cfg.net === 'devnet' ? 'Devnet has SOL only. USDC and stocks (TSLAx, NVDAx, SPYx) come with mainnet.' : '';
  window.addEventListener('janus:solwallet', refresh);
  await solWallet.restore();
  refresh();
  loadList();
}

function refresh() {
  for (const s of ['bull', 'bear']) $('side-' + s).setAttribute('aria-pressed', String(st.side === s));
  for (const b of $('pairs').children) b.setAttribute('aria-pressed', String(b.textContent === quoteFor(st.cfg.net, st.pair)?.name));
  const av = $('drop-av');
  if (st.image) { const u = URL.createObjectURL(st.image); av.replaceChildren(h('img', { src: u, alt: '' })); } else av.textContent = '+';
  const need = [], at = [];
  const miss = (label, id) => { need.push(label); at.push(id); };
  if (!st.side) miss('pick a side', 'side-bull');
  if (!$('name').value.trim()) miss('a name', 'name');
  if (!$('symbol').value.trim()) miss('a symbol', 'symbol');
  if (!st.image) miss('an image', 'image');
  if (st.image && st.image.size > 2 * 1024 * 1024) miss('a smaller image (2 MB max)', 'image');
  if (!$('risk').checked) miss('tick the risk note', 'risk');
  st.need = at;
  const b = $('launch');
  b.disabled = st.busy;
  b.textContent = need.length || solWallet.account ? 'Launch coin' : 'Connect wallet to launch';
  $('need').textContent = need.length ? 'Still needed: ' + need.join(', ') + (solWallet.account ? '.' : ', then connect a Solana wallet.') : solWallet.account ? `Ready. ${solWallet.name} will ask you to approve.` : 'Everything is filled in. Connect a Solana wallet to launch.';
}

async function connect() {
  try { await solWallet.connect(); log(`${solWallet.name} connected: ${solWallet.account.slice(0, 4)}…${solWallet.account.slice(-4)}.`, 'ok'); }
  catch (e) {
    if (e.code === 'NO_WALLET') {
      const links = walletLinks(location.href);
      log([`No Solana wallet in this browser. ${matchMedia('(max-width: 760px)').matches ? 'Open Janus inside your wallet app:' : 'Install Phantom, Solflare or Backpack, or open this page in a wallet app:'} `,
        ...links.flatMap((l, i) => [i ? ' · ' : '', h('a', { href: l.href, rel: 'noopener', text: l.name })])], 'warn');
    } else log(e.message || 'The wallet did not connect.', 'bad');
  }
  refresh();
}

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
    const meta = buildMetadata({ name: $('name').value, symbol: $('symbol').value, description: $('desc').value, image: 'pending', side: st.side });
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
      h('div', { class: 'acts' }, h('a', { class: 'btn', href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View transaction ↗' }), h('a', { class: 'btn', href: ex('address', pool.toBase58()), target: '_blank', rel: 'noopener', text: 'View pool ↗' }))));
    loadList();
  } catch (e) {
    console.error(e);
    log(/reject|denied|cancel/i.test(e.message) ? 'You cancelled in your wallet. Nothing was sent.' : (e.message || 'The launch failed.'), 'bad');
  } finally { st.busy = false; refresh(); }
}

const toDataUrl = (file) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });

// Metaplex metadata: name, symbol, uri are borsh strings after key(1) + update authority(32) + mint(32).
function readMetaplex(data) {
  let o = 65; const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const str = () => { const n = dv.getUint32(o, true); o += 4; const s = new TextDecoder().decode(data.subarray(o, o + n)); o += n; return s.replace(/\0+$/, ''); };
  return { name: str(), symbol: str(), uri: str() };
}

async function loadList() {
  const box = $('list');
  try {
    const pools = (await Promise.all(Object.values(st.cfg.configs).map((c) => st.client.state.getPoolsByConfig(c)))).flat();
    if (!pools.length) { box.replaceChildren(h('p', { class: 'note', text: 'No Janus coins on devnet yet. Launch the first.' })); return; }
    const mints = pools.map((p) => p.account.poolState?.baseMint ?? p.account.baseMint);
    const pdas = mints.map((m) => PublicKey.findProgramAddressSync([new TextEncoder().encode('metadata'), METADATA_PROGRAM.toBytes(), m.toBytes()], METADATA_PROGRAM)[0]);
    const infos = await st.conn.getMultipleAccountsInfo(pdas);
    const rows = await Promise.all(pools.map(async (p, i) => {
      const m = infos[i] ? readMetaplex(infos[i].data) : { name: '?', symbol: '?', uri: '' };
      let side = null;
      try { side = parseSide(await fetch(m.uri).then((r) => r.json())); } catch { /* unreadable metadata */ }
      const prog = await st.client.state.getPoolQuoteTokenCurveProgress(p.publicKey).catch(() => 0);
      return { ...m, side, prog, pool: p.publicKey.toBase58() };
    }));
    box.replaceChildren(...rows.map((r) => h('div', { class: 'crow', style: 'padding:10px 0;border-bottom:1px dashed var(--line2);display:flex;justify-content:space-between;gap:10px;align-items:center' },
      h('span', {}, h('b', { text: r.name }), ' ', h('small', { class: 'mono', text: '$' + r.symbol })),
      h('span', { style: 'display:flex;gap:8px;align-items:center' }, r.side ? h('span', { class: 'badge ' + r.side, text: (r.side === 'bull' ? '▲ ' : '▼ ') + SIDE_LABEL[r.side] }) : h('span', { class: 'badge none', text: 'No side' }), h('small', { class: 'mono', text: (r.prog * 100).toFixed(1) + '%' })))));
  } catch (e) { console.error(e); box.replaceChildren(h('p', { class: 'note', text: 'Could not load devnet coins right now.' })); }
}
