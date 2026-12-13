// Janus on Solana: the launch page. Bundled to site/app/launch.js.
import { page } from './page.mjs';
import { Keypair, PublicKey, Transaction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';
import BN from 'bn.js';
import { PUMP_SDK, computeFeesBps, getBuyTokenAmountFromSolAmount, getBuySolAmountFromTokenAmount, creatorVaultPda, feeSharingConfigPda } from '@pump-fun/pump-sdk';
import { SOL_PAIR, STOCK_PAIRS, pairByKey, solRates, SOL_MINT } from './pairs.mjs';
import { swapQuote, swapInstructions, lookupTables } from './jup.mjs';
import { NATIVE_MINT, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { parseAmount, formatAmount } from '../trade-lib.mjs';
import { h } from '../../site/js/common.js';
import { coinFace } from '../../site/js/coin-mark.js';
import { SOCIAL_ICONS } from '../../site/js/social-icons.js';
import { cleanSocial } from '../launch-lib.mjs';
import { buildMetadata, SIDE_LABEL, solRefusal, janusShares, janusSplit, DEFAULT_SPLIT, HOLDER_PCTS, holderBpsOf, curveStats, isPubkey } from './sol-lib.mjs';
import { sideBadge, solContext, pumpGlobal, sendAndConfirm, latestBlockhash, signFresh, expiredText, errDetail } from './board.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';

const $ = (id) => document.getElementById(id);
const st = { cfg: null, side: new URLSearchParams(location.search).get('side'), image: null, pair: 'SOL', busy: false, need: [] };

const log = (msg, kind = '') => { const s = $('status'); s.className = 'status ' + kind; s.replaceChildren(...[].concat(msg)); };
// A launch step in flight: the button says what is happening (with a spinner) and the status line explains it.
const step = (label, msg) => { st.step = label; refresh(); log(msg, 'wait'); };
// A button's busy state: spinner, label, and aria-busy for screen readers.
const busy = (b, label) => { b.setAttribute('aria-busy', label ? 'true' : 'false'); if (label) b.textContent = label; };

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
  $('testrun').addEventListener('click', () => onTestRun().catch((e) => { console.error(e); log(['The test run could not finish.', errDetail(e)], 'bad'); }).finally(() => { st.testing = false; busy($('testrun'), null); $('testrun').disabled = st.busy || st.connecting; $('testrun').textContent = 'Test run · sends nothing'; }));
  renderPairs();
  $('firstbuy').addEventListener('input', refresh);
  $('feeto').addEventListener('input', refresh);
  $('treasury').addEventListener('change', refresh);
  feeFacts().catch((e) => { console.error(e); $('pv-fee').textContent = 'n/a'; $('pv-share').textContent = '60% of it'; $('pv-grad').textContent = 'When the curve fills'; });
  window.addEventListener('janus:solwallet', refresh);
  await solWallet.restore();
  refresh();
}

// Fee facts for the preview card, from the program's live settings for a brand-new curve in the chosen pair.
async function feeFacts() {
  st.pump = await pumpGlobal();
  [st.feeConfig, st.quoteControl, st.rates] = await Promise.all([st.sdk.fetchFeeConfig().catch(() => null),
    st.cfg.net === 'mainnet' ? st.sdk.fetchQuoteControl().catch(() => null) : null, st.cfg.net === 'mainnet' ? solRates() : {}]);
  pairFacts();
}
const pairNow = () => pairByKey(st.pair) ?? SOL_PAIR;
// A new curve's starting pair reserve: the program's SOL default, or the stock's from the program's quote list.
function startReserve(pair) {
  if (!pair.stock) return st.pump.initialVirtualSolReserves;
  return st.quoteControl?.mints?.find?.((m) => m.mint.toBase58() === pair.mint)?.initialVirtualQuoteReserves ?? null;
}
// Coins a pair amount buys on a fresh curve, and the pair amount a number of coins costs.
const newCurve = (pair) => ({ global: st.pump, feeConfig: st.feeConfig, mintSupply: null, bondingCurve: null, quoteMint: pair.stock ? new PublicKey(pair.mint) : NATIVE_MINT, quoteControl: st.quoteControl });
function pairFacts() {
  const global = st.pump, pair = pairNow(); if (!global) return;
  const v0 = startReserve(pair);
  if (v0 == null) { for (const id of ['pv-fee', 'pv-share', 'pv-grad']) $(id).textContent = 'n/a'; $('fbchips').replaceChildren(); return; }
  // First-buy shortcuts by share of supply, priced on a fresh curve, in SOL (a stock pair's buy is paid in SOL and
  // swapped, so its SOL figure uses the stock's live price plus 1% for the swap).
  const supply = BigInt(global.tokenTotalSupply.toString()), rate = pair.stock ? st.rates?.[pair.mint] : 1;
  $('fbchips').replaceChildren(...(rate ? [1, 2, 5] : []).map((p) => {
    const raw = BigInt(getBuySolAmountFromTokenAmount({ ...newCurve(pair), amount: new BN(((supply * BigInt(p)) / 100n).toString()) }).toString());
    const lamports = pair.stock ? BigInt(Math.ceil((Number(raw) / 10 ** pair.decimals) * rate * 1.01 * 1e9)) : raw;
    const sol = formatAmount(((lamports + 99_999n) / 100_000n) * 100_000n, 9, 4).replace(/,/g, ''); // round up, so 1% buys at least 1%
    return h('button', { type: 'button', class: 'chip', onclick: () => { $('firstbuy').value = sol; refresh(); } }, p + '%', h('small', { text: sol + ' SOL' }));
  }));
  const f = computeFeesBps({ global, feeConfig: st.feeConfig, mintSupply: global.tokenTotalSupply, virtualQuoteReserves: v0, virtualTokenReserves: global.initialVirtualTokenReserves, quoteMint: pair.stock ? new PublicKey(pair.mint) : undefined });
  const bps = Number(f.creatorFeeBps.toString());
  $('pv-fee').textContent = +(bps / 100).toFixed(3) + '% of volume';
  st.creatorFeeBps = bps;
  $('pv-share').textContent = '≈ ' + +((bps / 100) * creatorBps() / 10000).toFixed(3) + '% of volume';
  const goal = curveStats({ virtualQuoteReserves: v0, virtualTokenReserves: global.initialVirtualTokenReserves, realTokenReserves: global.initialRealTokenReserves, tokenTotalSupply: global.tokenTotalSupply, initialVirtualQuoteReserves: v0 }, global, pair.decimals).goal;
  $('pv-grad').textContent = '≈ ' + (goal < 10 ? goal.toFixed(2) : Math.round(goal)) + ' ' + pair.symbol + ' raised';
  refresh();
}

// SOL, or one of the tokenized stocks the launch program accepts as a pair on mainnet (see pairs.mjs). Devnet has no
// stocks, so there they stay closed.
function renderPairs() {
  const live = st.cfg.net === 'mainnet';
  const chip = (p, on) => h('button', { type: 'button', class: 'chip', 'data-key': p.key, disabled: on ? null : true, title: on ? null : 'Mainnet only', 'aria-pressed': String(p.key === st.pair),
    onclick: on ? () => { st.pair = p.key; pairFacts(); refresh(); } : null }, p.stock ? p.name : 'SOL', p.stock ? h('small', { text: p.symbol }) : null);
  const group = (k, items) => h('div', { class: 'pgroup' }, h('span', { class: 'pgroup-k', text: k }), h('div', { class: 'chips' }, ...items));
  $('pairs').replaceChildren(group('Crypto', [chip(SOL_PAIR, true)]), group('Stocks', STOCK_PAIRS.map((p) => chip(p, live))));
}
function pairNote() {
  const p = pairNow();
  return st.cfg.net === 'devnet' ? 'Devnet pairs with SOL only. Stock pairs work on mainnet.'
    : p.stock ? `Your coin trades against ${p.name} stock (${p.symbol}): its price, market cap and fees are counted in ${p.symbol}. Buyers can still pay with SOL; the site swaps it into ${p.symbol} in the same transaction.`
    : 'Your coin trades against SOL. Or pick a stock: your coin is priced in shares of it, and its fees are paid in it.';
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

// The split this launch will lock: the creator's share after any holder share, and where the 30% goes.
const creatorBps = () => DEFAULT_SPLIT.creator - holderBpsOf(st.holderPct ?? 0);
// Bull: a stock-paired coin's treasury holds the stock. Bear: any coin's treasury shorts SOL.
const treasuryFits = () => st.side === 'bear' || (st.side === 'bull' && !!pairNow().stock);
const treasuryOn = () => !!st.cfg?.sideTreasury && treasuryFits() && $('treasury').checked;
function paintSplit() {
  const hp = st.holderPct ?? 0, hb = holderBpsOf(hp) / 100, cb = creatorBps() / 100, tr = treasuryOn();
  const parts = [['Janus', 10, '#0f137a'], ['You, the creator', cb, '#4f54e6'], ...(hb ? [['Your coin’s holders, daily', hb, '#8a8ef0']] : []),
    [tr ? (st.side === 'bear' ? 'Side Treasury: SOL short' : 'Side Treasury of ' + pairNow().symbol) : 'Buyback and burn of your coin', 30, '#aeb0ee']];
  $('splitbar').replaceChildren(...parts.map(([, n, c]) => h('i', { style: `flex:${n};background:${c}` })));
  $('splitlegend').replaceChildren(...parts.map(([t, n, c]) => h('div', {}, h('span', { class: 'sw', style: 'background:' + c }), t, h('b', { text: +n.toFixed(1) + '%' }))));
  $('holdersopt').hidden = !st.cfg?.holders;
  if (st.cfg?.holders) $('holderchips').replaceChildren(...HOLDER_PCTS.map((p) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(p === hp), onclick: () => { st.holderPct = p; refresh(); } },
    p ? p + '% of yours' : 'None', h('small', { text: p ? holderBpsOf(p) / 100 + '% of fees' : 'keep 60%' }))));
  const canTreasury = !!st.cfg?.sideTreasury;
  $('treasuryopt').hidden = !canTreasury;
  if (canTreasury) {
    const ok = treasuryFits();
    $('treasury').disabled = !ok;
    if (!ok) $('treasury').checked = false;
    $('treasurywhat').textContent = st.side === 'bear'
      ? 'the 30% goes into a SOL short (1x, with a stop) instead of buying back daily. When SOL falls, the gain buys back and burns your coin.'
      : 'the 30% builds a treasury of the stock instead of buying back daily. When the stock gains, the gain buys back and burns your coin.';
    $('treasurynote').textContent = ok ? '' : 'Pair your coin with a stock to switch it on.';
  }
  $('feetolabel').firstChild.textContent = `Send your ${+cb.toFixed(1)}% to another wallet `;
  if (st.creatorFeeBps != null) $('pv-share').textContent = '≈ ' + +((st.creatorFeeBps / 100) * creatorBps() / 10000).toFixed(3) + '% of volume';
}

let imgUrl = null, imgFor = null;
function refresh() {
  paintSplit();
  for (const s of ['bull', 'bear']) $('side-' + s).setAttribute('aria-pressed', String(st.side === s));
  for (const b of $('pairs').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.key === st.pair));
  if (st.image !== imgFor) { if (imgUrl) URL.revokeObjectURL(imgUrl); imgUrl = st.image ? URL.createObjectURL(st.image) : null; imgFor = st.image; }
  const nm = $('name').value.trim(), sy = $('symbol').value.trim().replace(/^\$/, '').toUpperCase();
  for (const id of ['pv-av', 'drop-av']) { const a = $(id); a.replaceChildren(); if (imgUrl) a.append(h('img', { src: imgUrl, alt: '', width: 96, height: 96 })); else a.textContent = id === 'pv-av' ? (sy || '?').slice(0, 2) : '+'; }
  $('pv-name').textContent = nm || 'Your coin'; $('pv-sym').textContent = '$' + (sy || 'SYMBOL');
  // Examples follow the side; the page head shows the side's face.
  const bear = st.side === 'bear';
  $('symbol').placeholder = bear ? 'JBEAR' : 'JBULL';
  $('name').placeholder = bear ? 'e.g. Janus Bear Coin…' : 'e.g. Janus Bull Coin…';
  if (st.side) document.querySelector('.pagehead')?.scene?.then((sc) => sc?.face(st.side));
  $('pv-side').replaceChildren(st.side ? sideBadge(st.side) : '');
  if (st.side && $('pcard').dataset.side !== st.side) { $('pcard').dataset.side = st.side; $('pface').replaceChildren(coinFace(st.side)); }
  $('pv-pair').textContent = pairNow().symbol;
  $('pairnote').textContent = pairNote();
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
  $('feetonote').textContent = ft.err ?? (ft.address ? `Your ${+(creatorBps() / 100).toFixed(1)}% goes to ${ft.address.slice(0, 4)}…${ft.address.slice(-4)}, locked for good. That wallet sees the coin under My coins and can pay out its fees.` : 'Locked at launch like the rest of the split. That wallet sees the coin under My coins and can pay out its fees.');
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
  b.disabled = st.busy || st.connecting;
  b.setAttribute('aria-disabled', String(need.length > 0));
  if (!st.testing) $('testrun').disabled = st.busy || st.connecting;
  busy(b, st.busy ? st.step ?? 'Launching…' : st.connecting ? 'Connecting…' : null);
  if (!st.busy && !st.connecting) b.textContent = need.length || solWallet.account ? 'Launch coin' : 'Connect wallet to launch';
  $('need').textContent = need.length ? 'Still needed: ' + need.join(', ') + (solWallet.account ? '.' : ', then connect a Solana wallet.') : solWallet.account ? `Ready. ${solWallet.name} will ask you to approve.` : 'Everything is filled in. Connect a Solana wallet to launch.';
}

const connect = async () => {
  st.connecting = true; refresh(); log('Waiting for your wallet…', 'wait');
  try { await solConnect(log); } finally { st.connecting = false; refresh(); }
};

async function onLaunch() {
  if (st.need.length) {
    const el = $(st.need[0]); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    (el.matches('input,textarea,button') ? el : el.querySelector('button,input') ?? el).focus({ preventScroll: true });
    return;
  }
  if (!solWallet.account) return connect();
  st.busy = true; st.step = 'Uploading…'; refresh(); $('success').replaceChildren();
  try {
    log('Uploading the image and details…', 'wait');
    const image = await toDataUrl(st.image);
    const meta = buildMetadata({ name: $('name').value, symbol: $('symbol').value, description: $('desc').value, image: 'pending', side: st.side, socials: st.links });
    const up = await fetch(st.cfg.upload, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image, meta }) });
    if (!up.ok) throw new Error((await up.json().catch(() => null))?.error ?? 'The upload failed. Try again.');
    const { uri } = await up.json();

    const pair = pairNow();
    const fb = firstBuy();
    step('Confirm in wallet…', `Building the launch. ${solWallet.name} will ask you to approve ${pair.stock && fb.lamports ? 'three' : 'two'} transactions at once…`);
    const mint = Keypair.generate();
    const owner = new PublicKey(solWallet.account);
    const shares = sharesFor(owner);
    // 1) create the coin. 2) lock the creator fee split (Janus 10, burn or treasury 30, creator, holders). Too big for
    // one transaction.
    const { createIxs, swap, budget } = await createParts({ owner, mint: mint.publicKey, meta, uri, pair, fb });
    const splitIxs = (await splitTx(mint.publicKey, owner, shares, pair)).instructions;
    // The launch refers to the accounts every launch shares through Janus's lookup table: without it a launch with a
    // first buy and a long name or link is over Solana's 1,232-byte limit.
    const table = await lookupTable();
    const swapLuts = swap ? await lookupTables(st.conn, swap.tables) : [];
    const build = ({ blockhash }) => [
      ...(swap ? [new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }), ...swap.setup, swap.swap, ...swap.cleanup] }).compileToV0Message(swapLuts))] : []),
      table
        ? new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: [...budget, ...createIxs] }).compileToV0Message([table]))
        : Object.assign(new Transaction().add(...budget, ...createIxs), { feePayer: owner, recentBlockhash: blockhash }),
      Object.assign(new Transaction().add(...splitIxs), { feePayer: owner, recentBlockhash: blockhash })];
    // The wallet signs first, then the new coin's key. Wallets such as Phantom may add a priority fee while
    // signing, which changes the transaction; a coin signature made before that would no longer match.
    const { signed, bh } = await signFresh(st.conn, build, (txs) => solWallet.signAll(txs),
      (secs) => step('Approve once more…', `That approval took ${Math.round(secs)} seconds, longer than the network allows. Approve once more in ${solWallet.name}, right away.`));
    const [signedSwap, walletCreate, signedSplit] = swap ? signed : [null, ...signed];
    // Wallets hand back their own copy of the transaction (Phantom uses its own library), so rebuild it as ours
    // from its bytes before adding the coin's signature. Keeps the wallet's signature and any edits it made.
    const signedCreate = ownCopy(walletCreate);
    if (signedCreate instanceof VersionedTransaction) signedCreate.sign([mint]); else signedCreate.partialSign(mint);
    if (signedSwap) { step('Swapping…', `Swapping your SOL into ${pair.symbol}. Waiting for the network to confirm…`); await sendOk(signedSwap, bh); }
    step('Creating coin…', 'Creating the coin. Waiting for the network to confirm…');
    const sig = await sendOk(signedCreate, bh);
    step('Locking split…', 'Coin confirmed. Locking the fee split. Waiting for the network to confirm…');
    let splitSig = null;
    try { splitSig = await sendOk(signedSplit, bh); }
    catch (e) { console.error(e); showRetry(mint.publicKey, owner, shares, meta, sig, pair); return; }
    showDone(mint.publicKey, meta, sig, splitSig);
  } catch (e) {
    console.error(e);
    const known = /Image|Name|Symbol|side|upload/i.test(e.message);
    const late = /blockhash|expired|block height exceeded/i.test(String(e?.message)) ? expiredText(e?.approvedIn ?? 0) : null;
    log(known ? e.message : [late ?? solRefusal(e).replace('trade', 'launch').replace('Nothing was traded', 'Nothing was launched'), errDetail(e)], 'bad');
  } finally { st.busy = false; st.step = null; refresh(); }
}

// The test run: builds this launch exactly as Launch would, for the connected wallet, and has the network simulate it.
// Nothing is signed or sent, and nothing is uploaded. The fee split can only be simulated once the coin exists, so
// it is checked by its size and by Janus's split rules, and its cost is the one measured on mainnet.
const SPLIT_RENT = 0.003; // SOL: the split's account, paid by the creator; measured on mainnet 2026-12-13 (3 or 4 shares)
const TX_LIMIT = 1232;
// Why a simulated step failed, in plain words where the network's answer is a known one.
const whyFailed = (err, logs) => {
  const e = JSON.stringify(err), l = (logs ?? []).join('\n');
  if (/InvalidAccountForFee|AccountNotFound/.test(e)) return 'This wallet has no SOL to pay the network fee.';
  if (/insufficient lamports|InsufficientFundsForRent|insufficient funds/i.test(e + l)) return 'Not enough SOL in this wallet for this step.';
  if (/Slippage|TooMuchSolRequired|TooLittleSolReceived/i.test(l)) return 'The price moved during the test. Run it again.';
  return lastLog(logs) ?? e;
};
const lastLog = (logs) => (logs ?? []).filter((l) => /Error Message:|failed|insufficient/i.test(l)).at(-1)?.replace(/^Program log: /, '').slice(0, 180) ?? null;

async function onTestRun() {
  if (!solWallet.account) return connect();
  const fb = firstBuy(), ft = feeTo();
  const miss = [!st.side && 'a side', !$('name').value.trim() && 'a name', !$('symbol').value.trim() && 'a symbol', fb.err && 'the first buy', ft.err && 'the fee wallet'].filter(Boolean);
  if (miss.length) { log(`For a test run, first fill in ${miss.join(', ')}. The image is not needed.`, 'bad'); return; }
  st.testing = true; $('testrun').disabled = true; busy($('testrun'), 'Testing…'); $('success').replaceChildren();
  log('Building the launch and asking the network to simulate it. Nothing is signed or sent…', 'wait');
  const owner = new PublicKey(solWallet.account), pair = pairNow(), mint = Keypair.generate().publicKey;
  const meta = buildMetadata({ name: $('name').value, symbol: $('symbol').value, description: $('desc').value, image: 'pending', side: st.side, socials: st.links });
  const uri = 'https://' + 'x'.repeat(40) + '.public.blob.vercel-storage.com/sol/' + 'x'.repeat(24) + '.json'; // as long as an upload's link
  // A stock first buy spends the stock its swap returns, which the wallet does not hold yet: the test checks the swap,
  // and the create without the buy.
  const stockBuy = !!(pair.stock && fb.lamports);
  const { createIxs, swap, budget } = await createParts({ owner, mint, meta, uri, pair, fb, withBuy: !stockBuy });
  const shares = sharesFor(owner), splitIxs = (await splitTx(mint, owner, shares, pair)).instructions;
  const table = await lookupTable(), swapLuts = swap ? await lookupTables(st.conn, swap.tables) : [];
  const [{ blockhash }, bal] = await Promise.all([st.conn.getLatestBlockhash(), st.conn.getBalance(owner)]);
  const v0 = (ixs, luts = []) => new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(luts));
  const steps = [];
  const sim = async (name, tx, note = null) => {
    const size = tx.serialize().length;
    const r = await st.conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: 'base64', addresses: [owner.toBase58()] } });
    const after = r.value.accounts?.[0]?.lamports;
    const ok = !r.value.err && size <= TX_LIMIT;
    steps.push({ name, ok, size, cost: after == null ? null : (bal - after) / 1e9, why: ok ? note : size > TX_LIMIT ? `Too large: ${size} of ${TX_LIMIT} bytes.` : whyFailed(r.value.err, r.value.logs) });
  };
  if (swap) await sim(`Swap SOL into ${pair.symbol} for your first buy`, v0([ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }), ...swap.setup, swap.swap, ...swap.cleanup], swapLuts));
  await sim(fb.lamports && !stockBuy ? 'Create the coin, with your first buy' : 'Create the coin', v0([...budget, ...createIxs], table ? [table] : []),
    stockBuy ? `Checked without the buy, which spends the ${pair.symbol} the swap returns.` : null);
  const splitSize = Object.assign(new Transaction().add(...splitIxs), { feePayer: owner, recentBlockhash: blockhash }).serialize({ requireAllSignatures: false, verifySignatures: false }).length;
  const back = janusSplit({ adminRevoked: true, shareholders: shares }, st.cfg);
  const ataRent = pair.stock ? (await st.conn.getMinimumBalanceForRentExemption(170)) / 1e9 : 0;
  steps.push({ name: 'Lock the fee split', ok: splitSize <= TX_LIMIT && !!back, size: splitSize, cost: SPLIT_RENT + ataRent + 0.00001,
    why: !back ? 'Janus would not recognise this split.' : splitSize > TX_LIMIT ? `Too large: ${splitSize} of ${TX_LIMIT} bytes.`
      : `${shares.map((x) => `${whoGets(x.address.toBase58(), owner)} ${+(x.shareBps / 100).toFixed(1)}%`).join(' · ')}. Checked by size and Janus’s rules; it can only be simulated once the coin exists. Cost as measured.` });
  const total = steps.reduce((t, x) => t + (x.cost ?? 0), 0), unknown = steps.some((x) => x.cost == null), have = bal / 1e9, enough = !unknown && have >= total + 0.005, allOk = steps.every((x) => x.ok);
  const sol = (n) => (n == null ? '?' : +n.toFixed(5) + ' SOL');
  log(allOk && enough ? 'Test run passed. Nothing was sent.' : allOk ? 'The transactions work, but this wallet is short of SOL. Nothing was sent.' : 'Test run: a step would fail. Nothing was sent.', allOk && enough ? 'ok' : 'bad');
  $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: allOk && enough ? 'Test run: all clear' : 'Test run: fix before launching' }),
    h('ul', { class: 'testrun' }, steps.map((x) => h('li', {}, h('b', { text: (x.ok ? '✓ ' : '✗ ') + x.name }), h('span', { class: 'mono', text: `${sol(x.cost)} · ${x.size} bytes` }), x.why ? h('small', { text: x.why }) : ''))),
    h('p', { class: 'note', text: `${unknown ? `At least ${sol(total)}: a failed step’s cost is known only once it passes` : `About ${sol(total)} in all`}, from ${solWallet.name}, which holds ${sol(have)}${enough ? '.' : '. Add SOL: keep about 0.005 SOL more than the launch costs.'} Network fees included. The image upload is not part of the test.` })));
}

const whoGets = (a, owner) => (a === st.cfg.janus ? 'Janus' : a === st.cfg.burn ? 'Buyback and burn' : a === st.cfg.sideTreasury ? 'Side Treasury'
  : a === st.cfg.holders ? 'Holders' : a === owner.toBase58() ? 'You' : 'Your fee wallet');

// The fee split's shareholders for a launch by owner (sol-lib janusShares).
const sharesFor = (owner) => janusShares({ janus: st.cfg.janus, burn: st.cfg.burn, creator: feeTo().address ?? owner.toBase58(),
  holders: st.cfg.holders ?? null, holderPct: st.cfg.holders ? st.holderPct ?? 0 : 0, treasury: treasuryOn() ? st.cfg.sideTreasury : null }).map((x) => ({ ...x, address: new PublicKey(x.address) }));

// The create step: the create instruction(s), the compute budget, and for a stock pair with a first buy the swap that
// goes first. With a first buy, the buy rides in the create, so nobody can buy before the creator. A stock pair's first
// buy is paid in SOL: a swap into the stock goes first, and the buy spends the least that swap can return.
// Shared by the launch and the test run, so the test checks the very same transactions.
async function createParts({ owner, mint, meta, uri, pair, fb, withBuy = true }) {
  const quote = pair.stock ? { quoteMint: new PublicKey(pair.mint), quoteTokenProgram: new PublicKey(pair.program) } : {};
  const base = { mint, name: meta.name, symbol: meta.symbol, uri, creator: owner, user: owner, mayhemMode: false };
  let createIxs, swap = null;
  if (fb.lamports && pair.stock) {
    const jq = await swapQuote({ inputMint: SOL_MINT, outputMint: pair.mint, amount: fb.lamports.toString(), slippageBps: 100 });
    const spend = BigInt(jq.otherAmountThreshold);
    const tokens = BigInt(getBuyTokenAmountFromSolAmount({ ...newCurve(pair), amount: new BN(spend.toString()) }).toString());
    swap = await swapInstructions(jq, owner);
    createIxs = withBuy
      ? await PUMP_SDK.createV2AndBuyV2Instructions({ global: st.pump, ...base, amount: new BN(tokens.toString()), quoteAmount: new BN(spend.toString()), ...quote })
      : [await PUMP_SDK.createV2Instruction({ ...base, ...quote })];
  } else if (fb.lamports) {
    createIxs = await PUMP_SDK.createV2AndBuyInstructions({ global: st.pump, ...base, amount: new BN(fb.tokens.toString()), solAmount: new BN(fb.lamports.toString()) });
  } else {
    createIxs = [await PUMP_SDK.createV2Instruction({ ...base, ...quote })];
  }
  // We set the priority fee ourselves, so wallets have no reason to edit the transaction.
  const budget = [ComputeBudgetProgram.setComputeUnitLimit({ units: fb.lamports ? 400_000 : 300_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS })];
  return { createIxs, swap, budget };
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
  const pair = pairNow();
  if (!st.pump || (pair.stock && !st.quoteControl)) return { lamports, tokens: null, pct: null, err: 'Loading the curve price…' };
  // A stock pair's buy is SOL swapped into the stock: estimated here at the stock's live price, quoted exactly at launch.
  const rate = pair.stock ? st.rates?.[pair.mint] : 1;
  if (!rate) return { lamports, tokens: null, pct: null, err: `No live ${pair.symbol} price right now. Try again in a minute, or launch without a first buy.` };
  const spend = pair.stock ? BigInt(Math.floor((Number(lamports) / 1e9 / rate) * 0.99 * 10 ** pair.decimals)) : lamports;
  const tokens = BigInt(getBuyTokenAmountFromSolAmount({ ...newCurve(pair), amount: new BN(spend.toString()) }).toString());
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

// A stock-paired coin locks its split with the fee program's token-pair instruction, which pays out any fees so
// far in the stock; the fee vault's stock account must exist first (made here, idempotent; the creator pays its
// rent, about 0.002 SOL). Checked by a mainnet dry-run 2026-12-12.
// Any trade between the launch and this transaction (newer trades leave the creator fee on the curve) would block the
// split, so it first sweeps those fees to the creator: harmless when there are none.
async function splitTx(mint, owner, shares, pair = pairNow()) {
  const sweep = await PUMP_SDK.sweepCreatorFeeInstruction({ payer: owner, mint, creator: owner, quoteMint: pair.stock ? new PublicKey(pair.mint) : NATIVE_MINT, ...(pair.stock ? { quoteTokenProgram: new PublicKey(pair.program) } : {}) });
  const cfgIx = await PUMP_SDK.createFeeSharingConfig({ creator: owner, mint, pool: null });
  if (!pair.stock) return new Transaction().add(sweep, cfgIx, await PUMP_SDK.updateFeeShares({ authority: owner, mint, currentShareholders: [owner], newShareholders: shares, bondingCurveComplete: false }));
  const qm = new PublicKey(pair.mint), qp = new PublicKey(pair.program), vault = creatorVaultPda(feeSharingConfigPda(mint));
  return new Transaction().add(sweep, cfgIx,
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(qm, vault, true, qp), vault, qm, qp),
    await PUMP_SDK.updateFeeSharesV2({ authority: owner, mint, currentShareholders: [owner], newShareholders: shares, bondingCurveComplete: false, quoteMint: qm, quoteTokenProgram: qp }));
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
      h('a', { class: 'btn', href: ex('tx', splitSig), target: '_blank', rel: 'noopener', text: 'View fee split ↗' }),
      h('a', { class: 'btn', href: '/check?mint=' + mint.toBase58(), text: 'Check this launch' }))));
}

// The coin exists but the split did not land. Until it does, the coin is not on the Janus board.
function showRetry(mint, owner, shares, meta, sig, pair) {
  log('The coin was created, but the fee split did not save. Finish setup to list it on Janus.', 'bad');
  const btn = h('button', { class: 'btn primary', type: 'button', text: 'Finish setup' });
  btn.addEventListener('click', async () => {
    btn.disabled = true; busy(btn, 'Confirm in wallet…'); log('Approve the fee split in your wallet…', 'wait');
    try {
      const ixs = (await splitTx(mint, owner, shares, pair)).instructions;
      const { signed: [signed], bh } = await signFresh(st.conn, ({ blockhash }) => [Object.assign(new Transaction().add(...ixs), { feePayer: owner, recentBlockhash: blockhash })],
        (txs) => solWallet.signAll(txs), () => { busy(btn, 'Approve once more…'); });
      busy(btn, 'Saving…'); log('Saving the fee split. Waiting for the network to confirm…', 'wait');
      showDone(mint, meta, sig, await sendOk(signed, bh));
    } catch (e) { console.error(e); log(solRefusal(e).replace('The trade did not go through. Nothing was traded.', 'The fee split did not save.'), 'bad'); btn.disabled = false; busy(btn, null); btn.textContent = 'Finish setup'; }
  });
  $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: `$${meta.symbol} needs one more step` }),
    h('p', { class: 'note', text: `Mint ${mint.toBase58()}. Lock the fee split to list it on the Janus board.` }),
    h('div', { class: 'acts' }, btn, h('a', { class: 'btn', href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View launch ↗' }))));
}

const toDataUrl = (file) => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(file); });
