// Janus on Solana: the launch page. Bundled to site/app/launch.js.
import { page } from './page.mjs';
import xs from './xstocks.json' with { type: 'json' };
import { Keypair, PublicKey, Transaction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';
import BN from 'bn.js';
import { PUMP_SDK, computeFeesBps, getBuyTokenAmountFromSolAmount, getBuySolAmountFromTokenAmount } from '@pump-fun/pump-sdk';
import { NATIVE_MINT } from '@solana/spl-token';
import { parseAmount, formatAmount } from '../trade-lib.mjs';
import { h } from '../../site/js/common.js';
import { coinFace } from '../../site/js/coin-mark.js';
import { SOCIAL_ICONS } from '../../site/js/social-icons.js';
import { cleanSocial } from '../launch-lib.mjs';
import { buildMetadata, SIDE_LABEL, solRefusal, janusShares, DEFAULT_SPLIT, curveStats, isPubkey } from './sol-lib.mjs';
import { sideBadge, solContext, pumpGlobal, sendAndConfirm, latestBlockhash, signFresh, expiredText, errDetail } from './board.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';

const $ = (id) => document.getElementById(id);
const st = { cfg: null, side: new URLSearchParams(location.search).get('side'), image: null, pair: 'SOL', busy: false, need: [] };

const log = (msg, kind = '') => { const s = $('status'); s.className = 'status ' + kind; s.replaceChildren(...[].concat(msg)); };

init().catch((e) => { console.error(e); log('Could not load the Solana preview. Reload to try again.', 'bad'); });

async function init() {
  page('/launch', log);
  Object.assign(st, await solContext());
  $('netflag').textContent = st.cfg.net === 'devnet' ? 'Solana devnet preview' : 'Solana';
  for (const s of ['bull', 'bear']) $('side-' + s).addEventListener('click', () => { st.side = s; refresh(); });
  for (const f of document.querySelectorAll('.sidecard .face')) f.append(coinFace(f.dataset.face));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = SOCIAL_ICONS[el.dataset.icon] ?? '';
  for (const id of ['name', 'symbol', 'desc', 'risk', ...SOCIALS.map((k) => 'soc-' + k)]) $(id).addEventListener('input', refresh);
  $('image').addEventListener('change', (e) => { st.image = e.target.files[0] ?? null; refresh(); });
  $('launch').addEventListener('click', onLaunch);
  renderPairs();
  $('firstbuy').addEventListener('input', refresh);
  $('feeto').addEventListener('input', refresh);
  feeFacts().catch((e) => { console.error(e); $('pv-fee').textContent = 'n/a'; $('pv-share').textContent = '60% of it'; $('pv-grad').textContent = 'When the curve fills'; });
  window.addEventListener('janus:solwallet', refresh);
  await solWallet.restore();
  refresh();
}

// Fee facts for the preview card, from the program's live settings for a brand-new curve.
async function feeFacts() {
  const global = st.pump = await pumpGlobal();
  const feeConfig = st.feeConfig = await st.sdk.fetchFeeConfig().catch(() => null);
  // First-buy shortcuts by share of supply, priced on this network's curve.
  const supply = BigInt(global.tokenTotalSupply.toString());
  $('fbchips').replaceChildren(...[1, 2, 5].map((p) => {
    const lamports = BigInt(getBuySolAmountFromTokenAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: new BN(((supply * BigInt(p)) / 100n).toString()), quoteMint: NATIVE_MINT }).toString());
    const sol = formatAmount(((lamports + 99_999n) / 100_000n) * 100_000n, 9, 4).replace(/,/g, ''); // round up, so 1% buys at least 1%
    return h('button', { type: 'button', class: 'chip', onclick: () => { $('firstbuy').value = sol; refresh(); } }, p + '%', h('small', { text: sol + ' SOL' }));
  }));
  refresh();
  const f = computeFeesBps({ global, feeConfig, mintSupply: global.tokenTotalSupply, virtualQuoteReserves: global.initialVirtualSolReserves, virtualTokenReserves: global.initialVirtualTokenReserves });
  const bps = Number(f.creatorFeeBps.toString());
  $('pv-fee').textContent = +(bps / 100).toFixed(3) + '% of volume';
  $('pv-share').textContent = '≈ ' + +((bps / 100) * DEFAULT_SPLIT.creator / 10000).toFixed(3) + '% of volume';
  const goal = curveStats({ virtualQuoteReserves: global.initialVirtualSolReserves, virtualTokenReserves: global.initialVirtualTokenReserves, realTokenReserves: global.initialRealTokenReserves, tokenTotalSupply: global.tokenTotalSupply }, global).goal;
  $('pv-grad').textContent = '≈ ' + (goal < 10 ? goal.toFixed(2) : Math.round(goal)) + ' SOL raised';
}

// SOL now. Stock pairs: the tokenized stocks the launch program accepts as a pair on mainnet (checked 2026-12-12
// against its live list); devnet has none, so they open with the mainnet launch.
const STOCK_PAIRS = ['NVDAx', 'TSLAx', 'SPYx', 'AAPLx', 'QQQx', 'MSTRx', 'COINx', 'HOODx', 'GOOGLx', 'METAx', 'AMZNx', 'MSFTx', 'PLTRx', 'CRCLx', 'GMEx', 'GLDx', 'AVGOx', 'MCDx', 'KOx', 'DFDVx'];
const STOCK_NAME = { SPYx: 'S&P 500', QQQx: 'Nasdaq 100', GLDx: 'Gold', MCDx: "McDonald's", KOx: 'Coca-Cola', GMEx: 'GameStop', DFDVx: 'DeFi Dev' };
const STOCKS = STOCK_PAIRS.map((k) => ({ key: k, name: STOCK_NAME[k] ?? xs.stocks.find((s) => s[0] === k)?.[1]?.replace(/ (Inc|Corp|Corporation)\.?$/, '') ?? k }));
function renderPairs() {
  const chip = (key, label, code, live) => h('button', { type: 'button', class: 'chip', 'data-key': key, disabled: live ? null : true, title: live ? null : 'Opens with the mainnet launch', 'aria-pressed': String(key === st.pair), onclick: live ? () => { st.pair = key; refresh(); } : null }, label, code ? h('small', { text: code }) : null);
  const group = (k, items) => h('div', { class: 'pgroup' }, h('span', { class: 'pgroup-k', text: k }), h('div', { class: 'chips' }, ...items));
  $('pairs').replaceChildren(
    group('Crypto', [chip('SOL', 'SOL', null, true)]),
    group('Stocks', STOCKS.map((s) => chip(s.key, s.name, s.key, false))));
  $('pairnote').textContent = st.cfg.net === 'devnet'
    ? 'Devnet pairs with SOL only. Stock pairs open with the mainnet launch: pair a Bull or Bear coin with Tesla, NVIDIA, the S&P 500 and more.'
    : 'Stock pairs open soon. Until then every coin trades against SOL.';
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
  $('pv-pair').textContent = 'SOL';
  const soc = readSocials();
  $('socnote').textContent = soc.bad.join('. ');
  $('pv-links').replaceChildren(...SOCIALS.filter((k) => soc.links[k]).map((k) => h('span', { class: 'pv-link', text: SOC_LABEL[k] })));
  st.links = soc.links;
  const fb = firstBuy();
  $('pv-buy').textContent = fb.err ? '…' : fb.lamports ? (fb.pct != null ? `${+fb.pct.toFixed(2)}% of supply` : $('firstbuy').value.trim() + ' SOL') : 'None';
  $('fbnote').textContent = fb.err ?? (fb.lamports && fb.tokens != null
    ? `About ${formatAmount(fb.tokens, 6, 0)} $${sy || 'COIN'}, ${+fb.pct.toFixed(2)}% of the 1B supply, plus the trading fee. Public on chain like every buy.`
    : 'Buy your own coin in the launch itself, at the opening price, before anyone else can. Public on chain like every buy.');
  $('firstbuy').toggleAttribute('aria-invalid', !!fb.err);
  const ft = feeTo();
  $('feeto').toggleAttribute('aria-invalid', !!ft.err);
  $('feetonote').textContent = ft.err ?? (ft.address ? `Your 60% goes to ${ft.address.slice(0, 4)}…${ft.address.slice(-4)}, locked for good. That wallet sees the coin under My coins and can pay out its fees.` : 'Locked at launch like the rest of the split. That wallet sees the coin under My coins and can pay out its fees.');
  const need = [], at = [];
  const miss = (label, id) => { need.push(label); at.push(id); };
  if (!st.side) miss('pick a side', 'side-bull');
  if (!$('name').value.trim()) miss('a name', 'name');
  if (!$('symbol').value.trim()) miss('a symbol', 'symbol');
  if (!st.image) miss('an image', 'image');
  if (st.image && st.image.size > 2 * 1024 * 1024) miss('a smaller image (2 MB max)', 'image');
  if (soc.bad.length) miss('fix the links', 'soc-' + SOCIALS.find((k) => $('soc-' + k).getAttribute('aria-invalid') === 'true'));
  if (fb.err) miss('fix the first buy', 'firstbuy');
  if (ft.err) miss('fix the fee wallet', 'feeto');
  if (!$('risk').checked) miss('tick the risk note', 'risk');
  st.need = at;
  const b = $('launch');
  // Faded until every field is filled; then it connects a wallet or launches.
  b.disabled = st.busy || need.length > 0;
  b.textContent = st.busy ? 'Launching…' : need.length || solWallet.account ? 'Launch coin' : 'Connect wallet to launch';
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

    log(`Building the launch. ${solWallet.name} will ask you to approve two transactions at once…`);
    const mint = Keypair.generate();
    const owner = new PublicKey(solWallet.account);
    const shares = janusShares({ janus: st.cfg.janus, burn: st.cfg.burn, creator: feeTo().address ?? owner.toBase58() }).map((x) => ({ ...x, address: new PublicKey(x.address) }));
    // 1) create the coin. 2) lock the creator fee split: Janus 10, burn 30, creator 60. Too big for one transaction.
    // With a first buy, the buy rides in the create transaction, so nobody can buy before the creator.
    const fb = firstBuy();
    const createIxs = fb.lamports
      ? await PUMP_SDK.createV2AndBuyInstructions({ global: st.pump, mint: mint.publicKey, name: meta.name, symbol: meta.symbol, uri, creator: owner, user: owner, amount: new BN(fb.tokens.toString()), solAmount: new BN(fb.lamports.toString()), mayhemMode: false })
      : [await PUMP_SDK.createV2Instruction({ mint: mint.publicKey, name: meta.name, symbol: meta.symbol, uri, creator: owner, user: owner, mayhemMode: false })];
    // We set the priority fee ourselves, so wallets have no reason to edit the transaction.
    const budget = [ComputeBudgetProgram.setComputeUnitLimit({ units: fb.lamports ? 400_000 : 300_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS })];
    const splitIxs = (await splitTx(mint.publicKey, owner, shares)).instructions;
    // The launch refers to the accounts every launch shares through Janus's lookup table: without it a launch with a
    // first buy and a long name or link is over Solana's 1,232-byte limit.
    const table = await lookupTable();
    const build = ({ blockhash }) => [
      table
        ? new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: [...budget, ...createIxs] }).compileToV0Message([table]))
        : Object.assign(new Transaction().add(...budget, ...createIxs), { feePayer: owner, recentBlockhash: blockhash }),
      Object.assign(new Transaction().add(...splitIxs), { feePayer: owner, recentBlockhash: blockhash })];
    // The wallet signs first, then the new coin's key. Wallets such as Phantom may add a priority fee while
    // signing, which changes the transaction; a coin signature made before that would no longer match.
    const { signed: [walletCreate, signedSplit], bh } = await signFresh(st.conn, build, (txs) => solWallet.signAll(txs),
      (secs) => log(`That approval took ${Math.round(secs)} seconds, longer than the network allows. Approve once more in ${solWallet.name}, right away.`));
    // Wallets hand back their own copy of the transaction (Phantom uses its own library), so rebuild it as ours
    // from its bytes before adding the coin's signature. Keeps the wallet's signature and any edits it made.
    const signedCreate = ownCopy(walletCreate);
    if (signedCreate instanceof VersionedTransaction) signedCreate.sign([mint]); else signedCreate.partialSign(mint);
    log('Creating the coin…');
    const sig = await sendOk(signedCreate, bh);
    log('Locking the fee split…');
    let splitSig = null;
    try { splitSig = await sendOk(signedSplit, bh); }
    catch (e) { console.error(e); showRetry(mint.publicKey, owner, shares, meta, sig); return; }
    showDone(mint.publicKey, meta, sig, splitSig);
  } catch (e) {
    console.error(e);
    const known = /Image|Name|Symbol|side|upload/i.test(e.message);
    const late = /blockhash|expired|block height exceeded/i.test(String(e?.message)) ? expiredText(e?.approvedIn ?? 0) : null;
    log(known ? e.message : [late ?? solRefusal(e).replace('trade', 'launch').replace('Nothing was traded', 'Nothing was launched'), errDetail(e)], 'bad');
  } finally { st.busy = false; refresh(); }
}

// The optional first buy: SOL typed in, tokens it buys on a fresh curve (fees included), and the share of supply.
const FIRST_BUY_MAX_PCT = 20; // a creator holding more than this would put buyers off and is likely a typo
// Optional: where the creator's 60% goes, if not the launching wallet. Not a Janus fee wallet.
function feeTo() {
  const v = $('feeto').value.trim();
  if (!v) return { address: null };
  if (!isPubkey(v)) return { err: 'That is not a Solana address.' };
  if (v === st.cfg.janus || v === st.cfg.burn) return { err: 'That is a Janus fee wallet. Use your own wallet or leave it empty.' };
  return { address: v };
}

function firstBuy() {
  const raw = $('firstbuy').value.trim();
  if (!raw || Number(raw) === 0) return { lamports: 0n };
  const lamports = parseAmount(raw, 9);
  if (!lamports) return { lamports: 0n, err: 'Enter the first buy as a SOL amount, like 0.5.' };
  if (!st.pump) return { lamports, tokens: null, pct: null, err: 'Loading the curve price…' };
  const tokens = BigInt(getBuyTokenAmountFromSolAmount({ global: st.pump, feeConfig: st.feeConfig, mintSupply: null, bondingCurve: null, amount: new BN(lamports.toString()), quoteMint: NATIVE_MINT }).toString());
  const pct = Number((tokens * 1_000_000n) / BigInt(st.pump.tokenTotalSupply.toString())) / 10_000;
  if (pct > FIRST_BUY_MAX_PCT) return { lamports: 0n, err: `That buys ${+pct.toFixed(1)}% of the supply. Keep the first buy at ${FIRST_BUY_MAX_PCT}% or less.` };
  return { lamports, tokens, pct };
}

function ownCopy(tx) {
  if ('version' in tx || tx instanceof VersionedTransaction) return VersionedTransaction.deserialize(tx.serialize());
  return Transaction.from(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}

const PRIORITY_MICROLAMPORTS = 50_000; // × 400k compute units ≈ 0.00002 SOL

let lut;
function lookupTable() {
  if (!st.cfg.lut) return null;
  lut ??= st.conn.getAddressLookupTable(new PublicKey(st.cfg.lut)).then((r) => r.value).catch((e) => { lut = null; throw e; });
  return lut;
}

async function splitTx(mint, owner, shares) {
  return new Transaction().add(
    await PUMP_SDK.createFeeSharingConfig({ creator: owner, mint, pool: null }),
    await PUMP_SDK.updateFeeShares({ authority: owner, mint, currentShareholders: [owner], newShareholders: shares, bondingCurveComplete: false }));
}

async function sendOk(signed, bh) {
  return (await sendAndConfirm(st.conn, signed, bh)).sig;
}

const ex = (kind, id) => `${st.cfg.explorer}/${kind}/${id}${st.cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;

function showDone(mint, meta, sig, splitSig) {
  log('Launched.', 'ok');
  $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: `$${meta.symbol} is live` }),
    h('p', { class: 'note', text: `${SIDE_LABEL[st.side]} side · mint ${mint.toBase58()} · fee split locked` }),
    h('div', { class: 'acts' }, h('a', { class: 'btn primary', href: '/coin?mint=' + mint.toBase58(), text: 'Open coin page' }),
      h('a', { class: 'btn', href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View launch ↗' }),
      h('a', { class: 'btn', href: ex('tx', splitSig), target: '_blank', rel: 'noopener', text: 'View fee split ↗' }))));
}

// The coin exists but the split did not land. Until it does, the coin is not on the Janus board.
function showRetry(mint, owner, shares, meta, sig) {
  log('The coin was created, but the fee split did not save. Finish setup to list it on Janus.', 'bad');
  const btn = h('button', { class: 'btn primary', type: 'button', text: 'Finish setup' });
  btn.addEventListener('click', async () => {
    btn.disabled = true; btn.textContent = 'Confirm in wallet…';
    try {
      const ixs = (await splitTx(mint, owner, shares)).instructions;
      const { signed: [signed], bh } = await signFresh(st.conn, ({ blockhash }) => [Object.assign(new Transaction().add(...ixs), { feePayer: owner, recentBlockhash: blockhash })],
        (txs) => solWallet.signAll(txs), () => { btn.textContent = 'Approve once more…'; });
      btn.textContent = 'Saving…';
      showDone(mint, meta, sig, await sendOk(signed, bh));
    } catch (e) { console.error(e); log(solRefusal(e).replace('The trade did not go through. Nothing was traded.', 'The fee split did not save.'), 'bad'); btn.disabled = false; btn.textContent = 'Finish setup'; }
  });
  $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: `$${meta.symbol} needs one more step` }),
    h('p', { class: 'note', text: `Mint ${mint.toBase58()}. Lock the fee split to list it on the Janus board.` }),
    h('div', { class: 'acts' }, btn, h('a', { class: 'btn', href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View launch ↗' }))));
}

const toDataUrl = (file) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
