// Janus on Solana: a coin's page with buy and sell on its bonding curve. Bundled to site/app/coin.js.
import { page } from './page.mjs';
import BN from 'bn.js';
import { PublicKey, Transaction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PUMP_SDK, bondingCurvePda, feeSharingConfigPda, getBuyTokenAmountFromSolAmount, getSellSolAmountFromTokenAmount, computeFeesBps } from '@pump-fun/pump-sdk';
import { h, fmt } from '../../site/js/common.js';
import { parseTrade, mergeTrades } from './trades-lib.mjs';
import { tradeEventsFor } from './trade-events.mjs';
import { chartSeries } from './chart-lib.mjs';
import { priceChart } from './chart-view.mjs';
import { parseAmount, formatAmount, minOut } from '../trade-lib.mjs';
import { SIDE_LABEL, isPubkey, solRefusal, SOL_RESERVE, janusSplit, curveStats } from './sol-lib.mjs';
import { solContext, pumpGlobal, rpcConnection, sendAndConfirm, signFresh, expiredText, errDetail } from './board.mjs';
import { coinInfos } from './chain.mjs';
import { pairOf, SOL_MINT } from './pairs.mjs';
import { poolOf } from './coins-lib.mjs';
import { swapQuote, swapInstructions, lookupTables } from './jup.mjs';
import { parsedTxs } from './txs.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';

const app = document.getElementById('app');
const SLIPS = [100, 300, 500];
const SOL_DEC = 9;
// with: on a stock-paired coin, whether the visitor pays (buy) and gets paid (sell) in SOL, swapped in the same
// transaction, or in the stock itself.
const st = { side: 'buy', slip: 300, quote: null, quoting: 0, busy: false, bal: { sol: null, coin: null, stock: null }, timer: 0, with: 'sol' };

main().catch((e) => { console.error(e); fail('Could not load this coin', 'Reload to try again.'); });

function fail(title, text) {
  app.replaceChildren(h('div', { class: 'empty', style: 'margin:80px 0' }, h('h3', { text: title }), text ? h('p', { text }) : null, h('a', { class: 'btn', href: '/explore', text: 'See every coin' })));
}

async function main() {
  page('/explore', setStatus);
  const q = new URLSearchParams(location.search);
  if (/^0x[0-9a-f]{40}$/i.test(q.get('a') ?? '')) { fail('This is an older Janus coin', 'Janus runs on Solana now. This link points to a coin from before the move, and it can’t be traded here.'); return; }
  if (!q.get('mint') && isPubkey(q.get('pool') ?? '')) { fail('This is an older Janus test coin', 'Janus moved its devnet preview to a new bonding curve. This link points to a test coin from before the move.'); return; }
  const mintId = q.get('mint') ?? '';
  if (!isPubkey(mintId)) { fail('Coin not found', 'This link has no valid coin address.'); return; }
  Object.assign(st, await solContext());
  st.mint = new PublicKey(mintId);
  st.curvePk = bondingCurvePda(st.mint);
  st.cfgPk = feeSharingConfigPda(st.mint);
  // Everything the page needs to start, asked for at once rather than one after another.
  const [global, feeConfig, [cfgAcc, mintAcc, curveAcc], infos] = await Promise.all([
    pumpGlobal(), st.sdk.fetchFeeConfig().catch(() => null),
    st.conn.getMultipleAccountsInfo([st.cfgPk, st.mint, st.curvePk], 'confirmed'),
    coinInfos(st.conn, [st.mint]).catch((e) => { console.warn(e); return [null]; })]);
  st.global = global; st.feeConfig = feeConfig;
  if (!mintAcc || !curveAcc) { fail('Coin not found', 'No coin lives at this address on ' + st.cfg.net + '.'); return; }
  st.tokenProgram = mintAcc.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  await setCurve(curveAcc);
  if (!st.pair) { fail('Not a Janus coin', 'This coin trades against a pair Janus does not list.'); return; }
  // Only coins with a locked split Janus writes count as Janus coins (sol-lib janusSplit).
  st.split = cfgAcc ? janusSplit(PUMP_SDK.decodeSharingConfig(cfgAcc), st.cfg) : null;
  st.creator = st.split?.creator ?? null;
  if (!st.creator) { fail('Not a Janus coin', 'This coin was not launched through Janus.'); return; }
  st.coin = infos[0] ?? (await coinInfos(st.conn, [st.mint]))[0];
  st.dec = 6;
  st.supply = BigInt(st.curve.tokenTotalSupply.toString());
  document.title = `${st.coin.name} ($${st.coin.symbol}) · Janus`;
  render();
  window.addEventListener('janus:solwallet', () => { balances().then(paint); paintTrades(); });
  await solWallet.restore();
  await balances(); paint(); paintTrades();
  setInterval(refreshLive, 15_000);
}

// Every 15 s while visible: fresh curve and price, and a fresh quote for any amount typed in. Keeps the status line.
async function refreshLive() {
  if (document.hidden || st.busy) return;
  try {
    await loadPool(); paintStats(); loadTrades();
    const amt = parseAmount(el.t.amount.value, inDec());
    if (amt && !st.quoting) { const q = await quoteNow(amt); if (!st.busy && parseAmount(el.t.amount.value, inDec()) === amt) { st.quote = q; paint(); } }
  } catch (e) { if (!/429/.test(e.message)) console.warn('refresh failed', e); }
}

// minSlot: after a trade, read state at least as new as the trade. The RPC is several servers; one a moment
// behind would otherwise hand back the curve from before the trade, and quotes would use stale prices.
async function loadPool(minSlot) {
  let acc;
  for (let i = 0; ; i++) {
    try { acc = await st.conn.getAccountInfo(st.curvePk, minSlot ? { commitment: 'confirmed', minContextSlot: minSlot } : 'confirmed'); break; }
    catch (e) { if (!minSlot || i >= 8 || !/context slot/i.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
  await setCurve(acc);
}
async function setCurve(acc) {
  st.curveAcc = acc;
  st.curve = acc ? PUMP_SDK.decodeBondingCurve(acc) : null;
  if (st.curve && !st.pair) {
    st.pair = pairOf(st.curve.quoteMint);
    if (st.pair) Object.assign(st, { qdec: st.pair.decimals, qmint: new PublicKey(st.pair.mint), qprog: new PublicKey(st.pair.program), stock: st.pair.stock });
  }
  st.stats = st.curve && st.pair ? curveStats(st.curve, st.global, st.qdec) : null;
  st.pool = st.curve?.complete && st.pair ? await poolState() : null;
}

// After graduation a coin trades in its canonical pool (coin and pair reserves held by the pool's token accounts).
// pool is null while the coin is still moving there.
async function poolState() {
  const pk = poolOf(st.mint, st.pair), vault = getAssociatedTokenAddressSync(st.qmint, pk, true, st.qprog);
  const accs = await st.conn.getMultipleParsedAccounts([getAssociatedTokenAddressSync(st.mint, pk, true, st.tokenProgram ?? TOKEN_2022_PROGRAM_ID), vault]);
  const [b, q] = accs.value.map((x) => x?.data?.parsed?.info?.tokenAmount?.amount);
  if (!b || !q || b === '0') return null;
  const base = BigInt(b), quote = BigInt(q);
  const price = (Number(quote) / 10 ** st.qdec) / (Number(base) / 1e6);
  return { pk, vault, base, quote, price, mcap: price * Number(st.supply ?? st.curve.tokenTotalSupply) / 1e6 };
}

const ex = (kind, id) => `${st.cfg.explorer}/${kind}/${id}${st.cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;
// An amount in the coin's pair (SOL or the stock), to 4 decimals, with its symbol.
const inPair = (raw) => formatAmount(((raw + 5n * 10n ** BigInt(st.qdec - 5)) / 10n ** BigInt(st.qdec - 4)) * 10n ** BigInt(st.qdec - 4), st.qdec, 4) + ' ' + st.pair.symbol;
const fmtPrice = (p) => (p === 0 ? '0' : p < 0.0001 ? p.toPrecision(3) : p.toFixed(6));

// ---------- layout
const el = {};
function render() {
  const c = st.coin, side = c.side;
  const av = h('span', { class: 'av', style: 'width:76px;height:76px' });
  if (c.image) av.append(h('img', { src: c.image, alt: '', width: 84, height: 84, referrerpolicy: 'no-referrer' })); else av.textContent = c.symbol.slice(0, 2);
  el.stats = h('div', { class: 'card' });
  el.holders = h('div', { class: 'card' }, h('h3', { text: 'Top holders' }), h('p', { class: 'note', text: 'Loading…' }));
  el.trades = h('div', { class: 'card' }, h('h3', { text: 'Trades' }), h('p', { class: 'note', text: 'Loading…' }));
  el.chart = priceChart(st.pair.symbol);
  el.trade = h('div', { class: 'card trade', id: 'trade' });
  const addr = (label, a, kind) => h('div', { style: 'margin-bottom:14px' }, h('div', { class: 'note', text: label }),
    h('a', { class: 'addr', href: ex(kind, a), target: '_blank', rel: 'noopener noreferrer', text: a + ' ↗' }));
  app.replaceChildren(
    side ? h('div', { class: 'sideband ' + side }, h('span', { text: side === 'bull' ? '▲ This coin fights for the Bulls' : '▼ This coin fights for the Bears' }), h('a', { href: '/launch?side=' + side, text: 'Launch for this side →' })) : document.createTextNode(''),
    h('div', { class: 'coinhead', 'data-side': side ?? 'none' }, av,
      h('div', {}, h('h1', { text: c.name }), h('div', { class: 'meta' }, h('span', { class: 'mono', text: '$' + c.symbol }),
        h('span', { class: 'badge ' + (side ?? 'none'), text: side ? (side === 'bull' ? '▲ ' : '▼ ') + SIDE_LABEL[side] : 'No side' }),
        h('span', { class: 'pill say', text: st.stock ? `Paired with ${st.pair.name} (${st.pair.symbol})` : 'Paired with SOL' }), st.cfg.net === 'devnet' ? h('span', { class: 'pill say', text: 'Devnet test coin' }) : null)),
      h('div', { class: 'cta' }, h('a', { class: 'btn primary', href: '#trade', text: 'Buy or sell ↓', onclick: (e) => { e.preventDefault(); el.trade.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); } }))),
    h('div', { class: 'cgrid' },
      h('div', { class: 'stack' }, el.stats, el.chart.el, el.trades, el.holders,
        h('div', { class: 'card' }, h('h3', { text: 'Details' }), addr('Token', c.mint, 'address'), addr('Bonding curve', st.curvePk.toBase58(), 'address'), addr('Creator', st.creator, 'address'), addr('Fee split (locked)', st.cfgPk.toBase58(), 'address'),
          c.description ? h('p', { class: 'note', style: 'white-space:pre-line', text: c.description }) : null,
          h('p', { class: 'note', text: 'Prices are set only by trading. Names, images and links are written by the creator and are not endorsed by Janus.' }))),
      h('div', { class: 'stack' }, el.trade)));
  paintStats();
  mountTrade();
  loadHolders();
  loadTrades();
  loadChart();
}

// ---- Trades: buys and sells on the curve, and in the pool after graduation. Newest first, 20 at a time.
const TRADES_PAGE = 20;
const tr = { list: [], cursors: null, more: false, loading: false };
function tradeSources() {
  const src = [st.curvePk];
  if (st.pool) src.push(st.pool.pk);
  return src;
}
async function fetchTrades(cursors) {
  const sources = tradeSources();
  const pages = await Promise.all(sources.map((a, i) => (cursors && cursors[i] === null ? [] : st.conn.getSignaturesForAddress(a, { limit: TRADES_PAGE, before: cursors?.[i] ?? undefined }, 'confirmed'))));
  const known = new Set(tr.list.map((t) => t.sig));
  const sigs = [...new Set(pages.flat().filter((x) => !x.err && !known.has(x.signature)).map((x) => x.signature))];
  const txs = [];
  for (let i = 0; i < sigs.length; i += 20) txs.push(...(await parsedTxs(st.conn, sigs.slice(i, i + 20))));
  const opts = { events: tradeEventsFor({ mint: st.mint.toBase58(), poolPk: st.pool?.pk.toBase58() ?? null, quoteMint: st.pair.mint, decimals: st.qdec }), mint: st.mint.toBase58(), curve: st.curvePk.toBase58(),
    curveVault: st.stock ? getAssociatedTokenAddressSync(st.qmint, st.curvePk, true, st.qprog).toBase58() : null, poolSolVault: st.pool ? st.pool.vault.toBase58() : null };
  return { trades: txs.map((t) => parseTrade(t, opts)).filter(Boolean), next: pages.map((p) => (p.length === TRADES_PAGE ? p.at(-1).signature : null)) };
}
async function loadTrades(more = false) {
  if (tr.loading) return;
  tr.loading = true;
  try {
    const { trades, next } = await fetchTrades(more ? tr.cursors : null);
    tr.list = mergeTrades(tr.list, trades);
    if (more || !tr.cursors) { tr.cursors = next; tr.more = next.some(Boolean); }
    paintTrades();
  } catch (e) {
    if (!/429/.test(e.message)) console.error(e);
    if (!tr.list.length) el.trades.replaceChildren(h('h3', { text: 'Trades' }), h('p', { class: 'note', text: 'The trade list is unavailable right now. Try again in a minute.' }));
  } finally { tr.loading = false; }
}
// The chart: the server's full trade history (cached, from launch) plus the trades this page has loaded since,
// so a new trade shows within seconds.
let chartSrv = null;
function loadChart() {
  fetch('/api/sol/chart?mint=' + st.mint.toBase58()).then((r) => (r.ok ? r.json() : Promise.reject(new Error('chart ' + r.status))))
    .then((d) => { chartSrv = d; paintChart(); })
    .catch((e) => { console.warn(e.message); paintChart(); if (!tr.list.length) el.chart.unavailable(); });
}
function paintChart() {
  if (!el.chart || st.supply == null) return;
  const trades = (chartSrv?.trades ?? []).map((t) => ({ ...t, sol: BigInt(t.sol) })).concat(tr.list);
  const me = solWallet.account;
  el.chart.update(chartSeries({ trades, start: chartSrv?.start ?? null, supply: Number(st.supply) / 10 ** st.dec, decimals: st.qdec }),
    (a) => (!a ? '' : a === me ? 'you' : a.slice(0, 4) + '…' + a.slice(-4)) + (a && a === st.creator ? ' · creator' : ''));
}

function paintTrades() {
  if (!el.trades || !tr.cursors) return;
  paintChart();
  const me = solWallet.account, sym = st.coin.symbol;
  const who = (a) => (a === me ? 'you' : a.slice(0, 4) + '…' + a.slice(-4)) + (a === st.creator ? ' · creator' : '');
  const rows = tr.list.map((t) => h('tr', { class: t.side },
    h('td', {}, h('span', { class: 'tside ' + t.side, text: t.launch ? 'Launch buy' : t.side === 'buy' ? 'Buy' : 'Sell' })),
    h('td', { class: 'n', text: formatAmount(t.tokens, st.dec, 0) }),
    h('td', { class: 'n', text: inPair(t.sol) }), // to the nearest 0.0001
    h('td', { class: 'mono', text: who(t.trader) }),
    h('td', { class: 'n' }, h('a', { href: ex('tx', t.sig), target: '_blank', rel: 'noopener noreferrer', title: new Date(t.time).toLocaleString(), text: fmt.ago(t.time) + ' ↗' }))));
  el.trades.replaceChildren(h('h3', { text: 'Trades' }),
    tr.list.length
      ? h('div', { class: 'tscroll' }, h('table', { class: 'trades' },
        h('thead', {}, h('tr', {}, ...['Side', '$' + sym, st.pair.symbol, 'Trader', 'When'].map((x, i) => h('th', { class: i && i < 3 ? 'n' : i === 4 ? 'n' : '', text: x })))),
        h('tbody', {}, rows)))
      : h('p', { class: 'note', text: 'No trades yet. Be the first.' }),
    tr.more ? h('button', { class: 'btn', type: 'button', style: 'margin-top:14px', text: tr.loading ? 'Loading…' : 'Load more', onclick: () => loadTrades(true) }) : '');
}

function paintStats() {
  const x = st.stats, p = st.pool;
  const pct = x.progress * 100;
  const price = p ? p.price : x.price, mcap = p ? p.mcap : x.mcap;
  const stage = !x.graduated ? 'Bonding curve' : p ? 'Graduated' : 'Moving to its pool';
  el.stats.replaceChildren(
    h('div', { class: 'statnum', text: fmtPrice(price) + ' ' + st.pair.symbol }), h('span', { class: 'note', text: 'Price per $' + st.coin.symbol + (st.stock ? `, in ${st.pair.name} stock` : '') }),
    h('div', { class: 'kv', style: 'margin-top:18px' },
      h('div', {}, h('b', { text: mcap.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + st.pair.symbol }), h('span', { text: 'Market cap' })),
      h('div', {}, h('b', { text: (p ? Number(p.quote) / 10 ** st.qdec : x.raised).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + st.pair.symbol }), h('span', { text: p ? 'In the pool, locked' : 'In the curve' })),
      h('div', {}, h('b', { text: st.split.creatorBps / 100 + '%' }), h('span', { text: 'Creator share of fees' })),
      st.split.holderBps ? h('div', {}, h('b', { text: st.split.holderBps / 100 + '%' }), h('span', { text: 'Fees paid to holders, daily' })) : '',
      st.split.treasury ? h('div', {}, h('b', { text: '30%' }), h('span', { text: 'Fees into its Side Treasury' })) : '',
      h('div', {}, h('b', { text: stage }), h('span', { text: 'Stage' }))),
    x.graduated
      ? h('p', { class: 'note', style: 'margin-top:20px', text: p ? 'The curve filled and the coin graduated. It now trades in its pool, where the liquidity is locked for good. The creator fee and its split carry on.' : 'The curve filled. The coin is moving to its pool, which usually takes a few moments. Trading reopens there.' })
      : h('div', { style: 'margin-top:20px' }, h('div', { class: 'note', style: 'display:flex;justify-content:space-between' },
        h('span', { text: `Progress to graduation at about ${x.goal < 10 ? x.goal.toFixed(2) : Math.round(x.goal)} ${st.pair.symbol}` }), h('span', { class: 'mono', text: pct.toFixed(1) + '%' })),
        h('div', { class: 'progress' }, h('i', { style: `width:${pct}%` }))));
}

async function loadHolders() {
  try {
    // The public RPC rate-limits this call hard; ask once, don't retry.
    const quick = rpcConnection(st.cfg, { commitment: 'confirmed', disableRetryOnRateLimit: true });
    const big = (await quick.getTokenLargestAccounts(st.mint)).value.slice(0, 10);
    const curveOwner = st.curvePk.toBase58(), poolOwner = poolOf(st.mint, st.pair).toBase58();
    const owners = await st.conn.getMultipleParsedAccounts(big.map((x) => x.address));
    const rows = big.map((x, i) => {
      const owner = owners.value[i]?.data?.parsed?.info?.owner ?? x.address.toBase58();
      const who = owner === curveOwner ? 'Bonding curve' : owner === poolOwner ? 'Pool (locked)' : owner.slice(0, 4) + '…' + owner.slice(-4) + (owner === st.creator ? ' · creator' : '');
      const share = Number((BigInt(x.amount) * 10000n) / st.supply) / 100;
      return h('tr', {}, h('td', { class: 'muted', text: String(i + 1) }), h('td', { class: 'addr', text: who }), h('td', { class: 'n', text: share.toFixed(2) + '%' }));
    });
    el.holders.replaceChildren(h('h3', { text: 'Top holders' }), h('table', {}, h('tbody', {}, rows)));
  } catch (e) { if (!/429/.test(e.message)) console.error(e); el.holders.replaceChildren(h('h3', { text: 'Top holders' }), h('p', { class: 'note', text: 'The holder list is unavailable right now. Try again in a minute.' })); }
}

// ---------- trade panel
// A SOL coin trades SOL for coins. A stock-paired coin trades the stock for coins on its curve or pool; with "SOL"
// picked (the default), a swap between SOL and the stock rides in the same transaction, before a buy or after a sell.
function mountTrade() {
  const t = el.t = {
    tabBuy: h('button', { type: 'button', class: 'tt buy', role: 'tab', text: 'Buy' }),
    tabSell: h('button', { type: 'button', class: 'tt sell', role: 'tab', text: 'Sell' }),
    amount: h('input', { class: 'tamt', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.0', 'aria-label': 'Amount' }),
    unit: h('span', { class: 'tunit' }), bal: h('button', { type: 'button', class: 'tbal' }), quick: h('div', { class: 'tquick' }),
    out: h('b', { class: 'tout', text: '0' }), outUnit: h('span', { class: 'tunit' }), min: h('span', { class: 'tmin' }),
    slip: h('div', { class: 'tslip' }), with: h('div', { class: 'tslip', role: 'group', 'aria-label': 'Trade with' }), fees: h('p', { class: 'note tnote' }),
    go: h('button', { type: 'button', class: 'btn primary lg tgo' }), status: h('p', { class: 'tstatus', role: 'status' }),
  };
  el.trade.replaceChildren(
    h('div', { class: 'ttabs', role: 'tablist' }, t.tabBuy, t.tabSell, h('i', { class: 'tind', 'aria-hidden': 'true' })),
    st.stock ? h('div', { class: 'tmeta' }, h('span', { class: 'tlab', text: 'Trade with' }), t.with) : '',
    h('label', { class: 'tfield' }, h('span', { class: 'tlab' }, h('span', { text: 'You pay' }), t.bal), h('span', { class: 'trow' }, t.amount, t.unit), t.quick),
    h('div', { class: 'tarrow', 'aria-hidden': 'true', text: '↓' }),
    h('div', { class: 'tfield out' }, h('span', { class: 'tlab' }, h('span', { text: 'You get, about' }), t.min), h('span', { class: 'trow' }, t.out, t.outUnit)),
    h('div', { class: 'tmeta' }, h('span', { class: 'tlab', text: 'Slippage' }), t.slip),
    t.go, t.status, t.fees);
  const reset = () => { t.amount.value = ''; st.quote = null; setStatus(''); paint(); };
  const switchTo = (s) => { if (st.side === s) return; st.side = s; reset(); };
  t.tabBuy.addEventListener('click', () => switchTo('buy'));
  t.tabSell.addEventListener('click', () => switchTo('sell'));
  t.amount.addEventListener('input', requote);
  t.bal.addEventListener('click', () => inBal() && fill(100));
  t.go.addEventListener('click', trade);
  st.withSet = (w) => { if (st.with === w) return; st.with = w; reset(); };
  paint();
}

function setStatus(msg, kind = '') { const s = el.t?.status; if (!s) return; s.className = 'tstatus ' + kind; s.replaceChildren(...[].concat(msg)); }
// The currency on the visitor's side of the trade: SOL, or the stock when trading a stock coin with the stock.
const direct = () => !st.stock || st.with === 'stock';
const cur = () => (st.stock && st.with === 'stock' ? { sym: st.pair.symbol, dec: st.qdec, bal: st.bal.stock } : { sym: 'SOL', dec: SOL_DEC, bal: st.bal.sol });
const inDec = () => (st.side === 'buy' ? cur().dec : st.dec);
const outDec = () => (st.side === 'buy' ? st.dec : cur().dec);
const inBal = () => (st.side === 'buy' ? cur().bal : st.bal.coin);

async function balances() {
  const a = solWallet.account;
  if (!a) { st.bal = { sol: null, coin: null, stock: null }; return; }
  try {
    const owner = new PublicKey(a);
    const sum = (r) => r.value.reduce((s, x) => s + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n);
    const [lamports, coin, stock] = await Promise.all([st.conn.getBalance(owner), st.conn.getParsedTokenAccountsByOwner(owner, { mint: st.mint }),
      st.stock ? st.conn.getParsedTokenAccountsByOwner(owner, { mint: st.qmint }) : null]);
    st.bal = { sol: BigInt(lamports), coin: sum(coin), stock: stock ? sum(stock) : null };
  } catch (e) { console.error(e); }
}

function paint() {
  const t = el.t; if (!t) return;
  const buy = st.side === 'buy', sym = st.coin.symbol, moving = st.curve.complete && !st.pool, c = cur();
  t.tabBuy.setAttribute('aria-selected', String(buy)); t.tabSell.setAttribute('aria-selected', String(!buy));
  el.trade.dataset.side = st.side;
  t.unit.textContent = buy ? c.sym : sym; t.outUnit.textContent = buy ? sym : c.sym;
  if (st.stock) t.with.replaceChildren(...[['sol', 'SOL'], ['stock', st.pair.symbol]].map(([k, l]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.with === k), text: l, onclick: () => st.withSet(k) })));
  const bal = inBal();
  t.bal.textContent = bal == null ? '' : 'Balance ' + formatAmount(bal, inDec());
  t.bal.title = bal == null ? '' : 'Use the whole balance';
  t.quick.replaceChildren(...(buy && c.sym === 'SOL' ? [['0.1', 100_000_000n], ['0.5', 500_000_000n], ['1', 1_000_000_000n]].map(([l]) => h('button', { type: 'button', class: 'chip', text: l + ' SOL', onclick: () => { t.amount.value = l; requote(); } }))
    : bal ? [25, 50, 100].map((p) => h('button', { type: 'button', class: 'chip', text: p === 100 ? 'Max' : p + '%', onclick: () => fill(p) })) : []));
  t.slip.replaceChildren(...SLIPS.map((s) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.slip === s), text: s / 100 + '%', onclick: () => { st.slip = s; requote(); } })));
  const q = st.quote, amt = parseAmount(t.amount.value, inDec());
  t.out.textContent = q ? formatAmount(q.out, outDec()) : st.quoting ? '…' : '0';
  t.min.textContent = q ? (buy && !q.pool && !st.stock ? 'pay at most ' + formatAmount(q.maxIn, SOL_DEC, 4) + ' SOL' : 'at least ' + formatAmount(q.min ?? minOut(q.out, st.slip), outDec())) : '';
  const f = feeBps();
  const swap = st.stock && st.with === 'sol' ? (buy ? ` Your SOL is swapped into ${st.pair.symbol} in the same transaction, then spent on the coin; any ${st.pair.symbol} left over stays in your wallet.` : ` The ${st.pair.symbol} you get is swapped into SOL in the same transaction; any extra from price moves stays in your wallet as ${st.pair.symbol}.`) : '';
  t.fees.replaceChildren(`${st.pool ? 'Trades in its pool. ' : ''}Fee ${st.pool ? 'about ' : ''}${(f.total / 100).toFixed(2)}% per trade, included in the quote.${swap} `, h('a', { href: '/rules#fees', text: 'Where it goes →' }));
  let label = buy ? `Buy ${sym}` : `Sell ${sym}`, off = false;
  if (moving) { label = 'Moving to its pool…'; off = true; }
  else if (!solWallet.account) label = 'Connect wallet';
  else if (!amt) { label = 'Enter an amount'; off = true; }
  else if (bal != null && amt > bal) { label = `Not enough ${buy ? c.sym : sym}`; off = true; }
  else if (!q) { label = st.quoting ? 'Getting a price…' : label; off = true; }
  t.go.textContent = st.busy ? 'Confirm in your wallet…' : label;
  t.go.disabled = st.busy || off;
  t.go.classList.toggle('bear', !buy);
}

function fill(p) {
  let n = (inBal() * BigInt(p)) / 100n;
  if (p === 100 && st.side === 'buy' && cur().sym === 'SOL') n = n > SOL_RESERVE ? n - SOL_RESERVE : 0n;
  el.t.amount.value = n > 0n ? formatAmount(n, inDec(), inDec()).replace(/,/g, '') : '';
  requote();
}

function feeBps() {
  // The fee tier follows market cap: read it from the pool after graduation (the curve's reserves are then zero),
  // and from the curve's starting reserves while a coin is between the two. Stock pairs pay their own flat schedule.
  const [vq, vt] = st.pool ? [new BN(st.pool.quote.toString()), new BN(st.pool.base.toString())]
    : !st.curve.virtualTokenReserves.isZero() ? [st.curve.virtualQuoteReserves, st.curve.virtualTokenReserves]
    : [st.stock ? st.curve.initialVirtualQuoteReserves : st.global.initialVirtualSolReserves, st.global.initialVirtualTokenReserves];
  const f = computeFeesBps({ global: st.global, feeConfig: st.feeConfig, mintSupply: st.curve.tokenTotalSupply, virtualQuoteReserves: vq, virtualTokenReserves: vt, quoteMint: st.curve.quoteMint, creatorFeeBps: st.curve.creatorFeeBps });
  const p = Number(f.protocolFeeBps.toString()), c = Number(f.creatorFeeBps.toString());
  return { protocol: p, creator: c, total: p + c };
}

// Coins a pair amount buys (curve or pool), and the pair amount coins sell for. Both fees included.
function coinsFor(quoteRaw) {
  if (st.pool) { const { base, quote } = st.pool; return ((base * quoteRaw) / (quote + quoteRaw)) * (10000n - BigInt(feeBps().total)) / 10000n; }
  return BigInt(getBuyTokenAmountFromSolAmount({ global: st.global, feeConfig: st.feeConfig, mintSupply: st.curve.tokenTotalSupply, bondingCurve: st.curve, amount: new BN(quoteRaw.toString()), quoteMint: st.curve.quoteMint }).toString());
}
function pairFor(coins) {
  if (st.pool) { const { base, quote } = st.pool; return ((quote * coins) / (base + coins)) * (10000n - BigInt(feeBps().total)) / 10000n; }
  return BigInt(getSellSolAmountFromTokenAmount({ global: st.global, feeConfig: st.feeConfig, mintSupply: st.curve.tokenTotalSupply, bondingCurve: st.curve, amount: new BN(coins.toString()) }).toString());
}

// Buy: amt is what the visitor pays (SOL or stock); sell: coins. Returns { amt, out, min?, ... }.
async function quoteNow(amt) {
  if (!st.stock) {
    if (st.pool) return poolQuote(amt);
    if (st.side === 'buy') return { amt, out: coinsFor(amt), maxIn: amt + (amt * BigInt(st.slip)) / 10000n };
    return { amt, out: pairFor(amt) };
  }
  const slipBps = st.slip;
  if (st.side === 'buy') {
    // With SOL, the swap's guaranteed least (otherAmountThreshold) is what the coin buy may spend.
    const jq = direct() ? null : await swapQuote({ inputMint: SOL_MINT, outputMint: st.pair.mint, amount: amt.toString(), slippageBps: slipBps });
    const spend = jq ? BigInt(jq.otherAmountThreshold) : amt, expect = jq ? BigInt(jq.outAmount) : amt;
    const out = coinsFor(expect), atLeast = coinsFor(spend);
    return { amt, out, min: minOut(atLeast, st.slip), spend, coins: atLeast, jq, pool: !!st.pool };
  }
  const stockOut = pairFor(amt), stockMin = minOut(stockOut, st.slip);
  if (direct()) return { amt, out: stockOut, min: stockMin, stockOut, stockMin, pool: !!st.pool };
  const jq = await swapQuote({ inputMint: st.pair.mint, outputMint: SOL_MINT, amount: stockMin.toString(), slippageBps: slipBps });
  return { amt, out: BigInt(jq.outAmount), min: BigInt(jq.otherAmountThreshold), stockOut, stockMin, jq, pool: !!st.pool };
}

const path = () => (st.side === 'buy' ? [NATIVE_MINT, st.mint] : [st.mint, NATIVE_MINT]);
async function poolQuote(amt) {
  let out = st.side === 'buy' ? coinsFor(amt) : pairFor(amt);
  if (solWallet.account) {
    try {
      const hops = await st.sdk.resolveMultiHopRoute(path(), st.side);
      out = BigInt((await st.sdk.simulateMultiHopSwap({ user: new PublicKey(solWallet.account), hops, side: st.side, amountIn: new BN(amt.toString()) })).toString());
    } catch (e) { console.warn('pool simulation failed, using the estimate', e); }
  }
  return { amt, out, pool: true };
}

function requote() {
  clearTimeout(st.timer); st.quote = null; setStatus('');
  const amt = parseAmount(el.t.amount.value, inDec());
  if (!amt) { st.quoting = 0; paint(); return; }
  const ticket = ++st.quoting; paint();
  st.timer = setTimeout(async () => {
    try { const q = await quoteNow(amt); if (ticket === st.quoting) { st.quote = q; st.quoting = 0; } }
    catch (e) { console.error(e); if (ticket === st.quoting) { st.quoting = 0; setStatus(/swap|route/i.test(e.message) ? e.message : solRefusal(e), 'bad'); } }
    paint();
  }, 300);
}

// The instructions for a stock-paired trade: the coin leg on its curve (v3) or pool, with the swap between SOL and
// the stock before a buy or after a sell when trading with SOL. Returns { ixs, tables }.
async function stockTradeIxs(q, owner) {
  const slip = st.slip / 100;
  let leg;
  if (st.side === 'buy') {
    leg = st.pool
      ? await PUMP_SDK.multiHopSwapInstructions({ user: owner, hops: await st.sdk.resolveMultiHopRoute([st.qmint, st.mint], 'buy'), side: 'buy', amountIn: new BN(q.spend.toString()), minAmountOut: new BN(minOut(q.coins, st.slip).toString()) })
      : await PUMP_SDK.buyExactQuoteInV3Instructions({ bondingCurve: st.curve, associatedUserAccountInfo: (await st.sdk.fetchBuyState(st.mint, owner, st.tokenProgram, st.qmint)).associatedUserAccountInfo,
        mint: st.mint, user: owner, amount: new BN(q.coins.toString()), quoteAmount: new BN(q.spend.toString()), slippage: slip, tokenProgram: st.tokenProgram, quoteTokenProgram: st.qprog });
  } else {
    leg = st.pool
      ? await PUMP_SDK.multiHopSwapInstructions({ user: owner, hops: await st.sdk.resolveMultiHopRoute([st.mint, st.qmint], 'sell'), side: 'sell', amountIn: new BN(q.amt.toString()), minAmountOut: new BN(q.stockMin.toString()) })
      : await PUMP_SDK.sellV3Instructions({ bondingCurve: st.curve, mint: st.mint, user: owner, amount: new BN(q.amt.toString()), quoteAmount: new BN(q.stockOut.toString()), slippage: slip, tokenProgram: st.tokenProgram, quoteTokenProgram: st.qprog });
  }
  if (!q.jq) return { ixs: leg, tables: [] };
  const sw = await swapInstructions(q.jq, owner);
  const swap = [...sw.setup, sw.swap, ...sw.cleanup];
  return { ixs: st.side === 'buy' ? [...swap, ...leg] : [...leg, ...swap], tables: sw.tables };
}

async function trade() {
  if (!solWallet.account) { await solConnect(setStatus); paint(); return; }
  const amt = parseAmount(el.t.amount.value, inDec()); if (!amt) return;
  const sell = st.side === 'sell';
  let approvedIn = 0;
  st.busy = true; paint();
  try {
    // Price again against the latest pool state, then send at once.
    setStatus('Checking the price…');
    await loadPool();
    const q = await quoteNow(amt);
    const owner = new PublicKey(solWallet.account);
    const slip = st.slip / 100; // the SDK takes percent
    let build;
    if (st.stock) {
      const { ixs, tables } = await stockTradeIxs(q, owner);
      const luts = await lookupTables(st.conn, [...new Set([...(st.cfg.lut ? [st.cfg.lut] : []), ...tables])]);
      const pre = [ComputeBudgetProgram.setComputeUnitLimit({ units: q.jq ? 1_000_000 : 500_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 })];
      build = (bh) => [new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: bh.blockhash, instructions: [...pre, ...ixs] }).compileToV0Message(luts))];
    } else {
      const ixs = st.pool
        ? await PUMP_SDK.multiHopSwapInstructions({ user: owner, hops: await st.sdk.resolveMultiHopRoute(path(), st.side), side: st.side, amountIn: new BN(amt.toString()), minAmountOut: new BN(minOut(q.out, st.slip).toString()) })
        : sell
        ? await PUMP_SDK.sellInstructions({ global: st.global, bondingCurveAccountInfo: st.curveAcc, bondingCurve: st.curve, mint: st.mint, user: owner, amount: new BN(amt.toString()), solAmount: new BN(q.out.toString()), slippage: slip, tokenProgram: st.tokenProgram, mayhemMode: st.curve.isMayhemMode })
        : await (async () => {
          const ata = await st.sdk.fetchBuyState(st.mint, owner, st.tokenProgram);
          return PUMP_SDK.buyInstructions({ global: st.global, bondingCurveAccountInfo: ata.bondingCurveAccountInfo, bondingCurve: ata.bondingCurve, associatedUserAccountInfo: ata.associatedUserAccountInfo, mint: st.mint, user: owner, amount: new BN(q.out.toString()), solAmount: new BN(amt.toString()), slippage: slip, tokenProgram: st.tokenProgram });
        })();
      build = (bh) => [Object.assign(new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: st.pool ? 400_000 : 300_000 }), ...ixs), { feePayer: owner, recentBlockhash: bh.blockhash })];
    }
    setStatus(`Confirm the trade in ${solWallet.name}…`);
    const got = await signFresh(st.conn, build, (txs) => solWallet.signAll(txs),
      (secs) => setStatus(`That approval took ${Math.round(secs)} seconds, longer than the network allows. Approve once more in ${solWallet.name}, right away.`));
    const [signed] = got.signed, bh = got.bh;
    approvedIn = got.approvedIn;
    setStatus('Sent. Waiting for it to land…');
    const { sig, slot } = await sendAndConfirm(st.conn, signed, bh);
    setStatus([`${sell ? 'Sold' : 'Bought'}. `, h('a', { href: ex('tx', sig), target: '_blank', rel: 'noopener noreferrer', text: 'View transaction ↗' })], 'ok');
    el.t.amount.value = ''; st.quote = null;
    await loadPool(slot); paintStats(); loadHolders(); loadTrades();
  } catch (e) {
    console.error(e);
    const late = /blockhash|expired|block height exceeded/i.test(String(e?.message)) ? expiredText(e?.approvedIn ?? approvedIn) : null;
    setStatus([late ?? (/swap|route/i.test(e?.message ?? '') ? e.message : solRefusal(e)), errDetail(e)], 'bad');
  }
  st.busy = false;
  await balances(); paint();
}
