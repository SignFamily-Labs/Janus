// Janus on Solana: a coin's page with buy and sell on its Meteora bonding curve. Bundled to site/sol-coin.bundle.js.
import { page } from './page.mjs';
import BN from 'bn.js';
import { Connection, PublicKey } from '@solana/web3.js';
import { DynamicBondingCurveClient, SwapMode, getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { h } from '../../site/js/common.js';
import { parseAmount, formatAmount, minOut } from '../trade-lib.mjs';
import { SIDE_LABEL, isPubkey, priceFromSqrt, tradeFees, solRefusal, SOL_RESERVE } from './sol-lib.mjs';
import { coinInfos } from './chain.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';

const app = document.getElementById('app');
const SLIPS = [100, 300, 500];
const SOL_DEC = 9;
const st = { side: 'buy', slip: 300, quote: null, quoting: 0, busy: false, bal: { sol: null, coin: null }, timer: 0 };

main().catch((e) => { console.error(e); fail('Could not load this coin', 'Reload to try again.'); });

function fail(title, text) {
  app.replaceChildren(h('div', { class: 'empty', style: 'margin:80px 0' }, h('h3', { text: title }), text ? h('p', { text }) : null, h('a', { class: 'btn', href: '/explore', text: 'See every coin' })));
}

async function main() {
  page('/explore', setStatus);
  const poolId = new URLSearchParams(location.search).get('pool') ?? '';
  if (/^0x[0-9a-f]{40}$/i.test(new URLSearchParams(location.search).get('a') ?? '')) { fail('This is an older Janus coin', 'Janus runs on Solana now. This link points to a coin from before the move, and it can’t be traded here.'); return; }
  if (!isPubkey(poolId)) { fail('Coin not found', 'This link has no valid pool address.'); return; }
  st.cfg = await fetch('/sol.json').then((r) => r.json());
  st.conn = new Connection(st.cfg.rpc, 'confirmed');
  st.client = new DynamicBondingCurveClient(st.conn, 'confirmed');
  st.poolPk = new PublicKey(poolId);
  await loadPool();
  if (!st.pool) { fail('Coin not found', 'No Janus pool lives at this address on ' + st.cfg.net + '.'); return; }
  // Only Janus's own config keys count as Janus coins.
  if (!Object.values(st.cfg.configs).includes(st.ps.config.toBase58())) { fail('Not a Janus coin', 'This pool was not launched through Janus.'); return; }
  st.config = await st.client.state.getPoolConfig(st.ps.config);
  st.mint = st.ps.baseMint;
  [st.coin] = await coinInfos(st.conn, [st.mint]);
  st.dec = st.config.tokenDecimal;
  st.supply = BigInt((await st.conn.getTokenSupply(st.mint)).value.amount);
  document.title = `${st.coin.name} ($${st.coin.symbol}) · Janus`;
  render();
  window.addEventListener('janus:solwallet', () => balances().then(paint));
  await solWallet.restore();
  await balances(); paint();
}

async function loadPool() {
  st.pool = await st.client.state.getPool(st.poolPk);
  st.ps = st.pool ? (st.pool.poolState ?? st.pool) : null;
}

const ex = (kind, id) => `${st.cfg.explorer}/${kind}/${id}${st.cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;
const sol = (lamports, digits = 4) => formatAmount(lamports, SOL_DEC, digits);
const fmtPrice = (p) => (p === 0 ? '0' : p < 0.0001 ? p.toPrecision(3) : p.toFixed(6));

// ---------- layout
const el = {};
function render() {
  const c = st.coin, side = c.side;
  const av = h('span', { class: 'av', style: 'width:76px;height:76px' });
  if (c.image) av.append(h('img', { src: c.image, alt: '', referrerpolicy: 'no-referrer' })); else av.textContent = c.symbol.slice(0, 2);
  el.stats = h('div', { class: 'card' });
  el.holders = h('div', { class: 'card' }, h('h3', { text: 'Top holders' }), h('p', { class: 'note', text: 'Loading…' }));
  el.trade = h('div', { class: 'card trade', id: 'trade' });
  const addr = (label, a, kind) => h('div', { style: 'margin-bottom:14px' }, h('div', { class: 'note', text: label }),
    h('a', { class: 'addr', href: ex(kind, a), target: '_blank', rel: 'noopener noreferrer', text: a + ' ↗' }));
  app.replaceChildren(
    side ? h('div', { class: 'sideband ' + side }, h('span', { text: side === 'bull' ? '▲ This coin fights for the Bulls' : '▼ This coin fights for the Bears' }), h('a', { href: '/launch?side=' + side, text: 'Launch for this side →' })) : document.createTextNode(''),
    h('div', { class: 'coinhead', 'data-side': side ?? 'none' }, av,
      h('div', {}, h('h1', { text: c.name }), h('div', { class: 'meta' }, h('span', { class: 'mono', text: '$' + c.symbol }),
        h('span', { class: 'badge ' + (side ?? 'none'), text: side ? (side === 'bull' ? '▲ ' : '▼ ') + SIDE_LABEL[side] : 'No side' }),
        h('span', { class: 'pill say', text: 'Paired with SOL' }), st.cfg.net === 'devnet' ? h('span', { class: 'pill say', text: 'Devnet test coin' }) : null)),
      h('div', { class: 'cta' }, h('a', { class: 'btn primary', href: '#trade', text: 'Buy or sell ↓', onclick: (e) => { e.preventDefault(); el.trade.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); } }))),
    h('div', { class: 'cgrid' },
      h('div', { class: 'stack' }, el.stats, el.holders,
        h('div', { class: 'card' }, h('h3', { text: 'Details' }), addr('Token', c.mint, 'address'), addr('Pool', st.poolPk.toBase58(), 'address'), addr('Creator', st.ps.creator.toBase58(), 'address'),
          c.description ? h('p', { class: 'note', style: 'white-space:pre-line', text: c.description }) : null,
          h('p', { class: 'note', text: 'Prices are set only by trading. Names, images and links are written by the creator and are not endorsed by Janus.' }))),
      h('div', { class: 'stack' }, el.trade)));
  paintStats();
  mountTrade();
  loadHolders();
}

function paintStats() {
  const price = priceFromSqrt(st.ps.sqrtPrice, st.dec, SOL_DEC);
  const mcap = price * Number(st.supply) / 10 ** st.dec;
  const raised = BigInt(st.ps.quoteReserve.toString()), goal = BigInt(st.config.migrationQuoteThreshold.toString());
  const pct = goal ? Math.min(100, Number((raised * 10000n) / goal) / 100) : 0;
  const done = Number(st.ps.isMigrated) === 1;
  el.stats.replaceChildren(
    h('div', { class: 'statnum', text: fmtPrice(price) + ' SOL' }), h('span', { class: 'note', text: 'Price per $' + st.coin.symbol }),
    h('div', { class: 'kv', style: 'margin-top:18px' },
      h('div', {}, h('b', { text: mcap.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' SOL' }), h('span', { text: 'Market cap' })),
      h('div', {}, h('b', { text: sol(raised, 3) + ' SOL' }), h('span', { text: 'In the curve' })),
      h('div', {}, h('b', { text: Number(st.config.creatorTradingFeePercentage) + '%' }), h('span', { text: 'Creator share of fees' })),
      h('div', {}, h('b', { text: done ? 'Graduated' : 'Bonding curve' }), h('span', { text: 'Stage' }))),
    h('div', { style: 'margin-top:20px' }, h('div', { class: 'note', style: 'display:flex;justify-content:space-between' },
      h('span', { text: `Progress to graduation at ${sol(goal, 2)} SOL` }), h('span', { class: 'mono', text: pct.toFixed(1) + '%' })),
      h('div', { class: 'progress' }, h('i', { style: `width:${pct}%` }))));
}

async function loadHolders() {
  try {
    // The public RPC rate-limits this call hard; ask once, don't retry.
    const quick = new Connection(st.cfg.rpc, { commitment: 'confirmed', disableRetryOnRateLimit: true });
    const big = (await quick.getTokenLargestAccounts(st.mint)).value.slice(0, 10);
    const vault = st.ps.baseVault.toBase58();
    const owners = await st.conn.getMultipleParsedAccounts(big.map((x) => x.address));
    const rows = big.map((x, i) => {
      const owner = owners.value[i]?.data?.parsed?.info?.owner ?? x.address.toBase58();
      const who = x.address.toBase58() === vault ? 'Bonding curve' : owner.slice(0, 4) + '…' + owner.slice(-4) + (owner === st.ps.creator.toBase58() ? ' · creator' : '');
      const share = Number((BigInt(x.amount) * 10000n) / st.supply) / 100;
      return h('tr', {}, h('td', { class: 'muted', text: String(i + 1) }), h('td', { class: 'addr', text: who }), h('td', { class: 'n', text: share.toFixed(2) + '%' }));
    });
    el.holders.replaceChildren(h('h3', { text: 'Top holders' }), h('table', {}, h('tbody', {}, rows)));
  } catch (e) { if (!/429/.test(e.message)) console.error(e); el.holders.replaceChildren(h('h3', { text: 'Top holders' }), h('p', { class: 'note', text: 'The holder list is unavailable right now. Try again in a minute.' })); }
}

// ---------- trade panel
function mountTrade() {
  const t = el.t = {
    tabBuy: h('button', { type: 'button', class: 'tt buy', role: 'tab', text: 'Buy' }),
    tabSell: h('button', { type: 'button', class: 'tt sell', role: 'tab', text: 'Sell' }),
    amount: h('input', { class: 'tamt', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.0', 'aria-label': 'Amount' }),
    unit: h('span', { class: 'tunit' }), bal: h('button', { type: 'button', class: 'tbal' }), quick: h('div', { class: 'tquick' }),
    out: h('b', { class: 'tout', text: '0' }), outUnit: h('span', { class: 'tunit' }), min: h('span', { class: 'tmin' }),
    slip: h('div', { class: 'tslip' }), fees: h('p', { class: 'note tnote' }),
    go: h('button', { type: 'button', class: 'btn primary lg tgo' }), status: h('p', { class: 'tstatus', role: 'status' }),
  };
  el.trade.replaceChildren(
    h('div', { class: 'ttabs', role: 'tablist' }, t.tabBuy, t.tabSell, h('i', { class: 'tind', 'aria-hidden': 'true' })),
    h('label', { class: 'tfield' }, h('span', { class: 'tlab' }, h('span', { text: 'You pay' }), t.bal), h('span', { class: 'trow' }, t.amount, t.unit), t.quick),
    h('div', { class: 'tarrow', 'aria-hidden': 'true', text: '↓' }),
    h('div', { class: 'tfield out' }, h('span', { class: 'tlab' }, h('span', { text: 'You get, about' }), t.min), h('span', { class: 'trow' }, t.out, t.outUnit)),
    h('div', { class: 'tmeta' }, h('span', { class: 'tlab', text: 'Slippage' }), t.slip),
    t.go, t.status, t.fees);
  const switchTo = (s) => { if (st.side === s) return; st.side = s; t.amount.value = ''; st.quote = null; setStatus(''); paint(); };
  t.tabBuy.addEventListener('click', () => switchTo('buy'));
  t.tabSell.addEventListener('click', () => switchTo('sell'));
  t.amount.addEventListener('input', requote);
  t.bal.addEventListener('click', () => inBal() && fill(100));
  t.go.addEventListener('click', trade);
  paint();
}

function setStatus(msg, kind = '') { const s = el.t?.status; if (!s) return; s.className = 'tstatus ' + kind; s.replaceChildren(...[].concat(msg)); }
const inDec = () => (st.side === 'buy' ? SOL_DEC : st.dec);
const outDec = () => (st.side === 'buy' ? st.dec : SOL_DEC);
const inBal = () => (st.side === 'buy' ? st.bal.sol : st.bal.coin);

async function balances() {
  const a = solWallet.account;
  if (!a) { st.bal = { sol: null, coin: null }; return; }
  try {
    const owner = new PublicKey(a);
    const [lamports, accts] = await Promise.all([st.conn.getBalance(owner), st.conn.getParsedTokenAccountsByOwner(owner, { mint: st.mint })]);
    st.bal = { sol: BigInt(lamports), coin: accts.value.reduce((s, x) => s + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n) };
  } catch (e) { console.error(e); }
}

function paint() {
  const t = el.t; if (!t) return;
  const buy = st.side === 'buy', sym = st.coin.symbol, done = Number(st.ps.isMigrated) === 1;
  t.tabBuy.setAttribute('aria-selected', String(buy)); t.tabSell.setAttribute('aria-selected', String(!buy));
  el.trade.dataset.side = st.side;
  t.unit.textContent = buy ? 'SOL' : sym; t.outUnit.textContent = buy ? sym : 'SOL';
  const bal = inBal();
  t.bal.textContent = bal == null ? '' : 'Balance ' + formatAmount(bal, inDec());
  t.bal.title = bal == null ? '' : 'Use the whole balance';
  t.quick.replaceChildren(...(buy ? [['0.1', 100_000_000n], ['0.5', 500_000_000n], ['1', 1_000_000_000n]].map(([l, v]) => h('button', { type: 'button', class: 'chip', text: l + ' SOL', onclick: () => { t.amount.value = l; requote(); } }))
    : bal ? [25, 50, 100].map((p) => h('button', { type: 'button', class: 'chip', text: p === 100 ? 'Max' : p + '%', onclick: () => fill(p) })) : []));
  t.slip.replaceChildren(...SLIPS.map((s) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.slip === s), text: s / 100 + '%', onclick: () => { st.slip = s; paint(); } })));
  const q = st.quote, amt = parseAmount(t.amount.value, inDec());
  t.out.textContent = q ? formatAmount(q.out, outDec()) : st.quoting ? '…' : '0';
  t.min.textContent = q ? 'at least ' + formatAmount(minOut(q.out, st.slip), outDec()) : '';
  if (q) {
    const f = tradeFees(q.raw, Number(st.config.creatorTradingFeePercentage));
    t.fees.textContent = `Fee ${sol(f.total, 6)} SOL: creator ${sol(f.creator, 6)}, Janus and buyback ${sol(f.janus, 6)}, Meteora ${sol(f.meteora, 6)}. Included in the quote.`;
  } else t.fees.textContent = `Trades the coin's Meteora bonding curve on Solana ${st.cfg.net}. A ${(Number(st.config.poolFees.baseFee.cliffFeeNumerator) / 1e7).toFixed(2)}% fee is included in every quote.`;
  let label = buy ? `Buy ${sym}` : `Sell ${sym}`, off = false;
  if (done) { label = 'Graduated: curve closed'; off = true; }
  else if (!solWallet.account) label = 'Connect wallet';
  else if (!amt) { label = 'Enter an amount'; off = true; }
  else if (bal != null && amt > bal) { label = `Not enough ${buy ? 'SOL' : sym}`; off = true; }
  else if (!q) { label = st.quoting ? 'Getting a price…' : label; off = true; }
  t.go.textContent = st.busy ? 'Confirm in your wallet…' : label;
  t.go.disabled = st.busy || off;
  t.go.classList.toggle('bear', !buy);
}

function fill(p) {
  let n = (inBal() * BigInt(p)) / 100n;
  if (p === 100 && st.side === 'buy') n = n > SOL_RESERVE ? n - SOL_RESERVE : 0n;
  el.t.amount.value = n > 0n ? formatAmount(n, inDec(), inDec()).replace(/,/g, '') : '';
  requote();
}

async function quoteNow(amt) {
  const point = await getCurrentPoint(st.conn, st.config.activationType);
  const raw = st.client.pool.swapQuote2({ virtualPool: st.pool, config: st.config, swapBaseForQuote: st.side === 'sell', amountIn: new BN(amt.toString()), slippageBps: st.slip, currentPoint: point, swapMode: SwapMode.ExactIn, hasReferral: false });
  return { amt, out: BigInt(raw.outputAmount.toString()), raw };
}

function requote() {
  clearTimeout(st.timer); st.quote = null; setStatus('');
  const amt = parseAmount(el.t.amount.value, inDec());
  if (!amt) { st.quoting = 0; paint(); return; }
  const ticket = ++st.quoting; paint();
  st.timer = setTimeout(async () => {
    try { const q = await quoteNow(amt); if (ticket === st.quoting) { st.quote = q; st.quoting = 0; } }
    catch (e) { console.error(e); if (ticket === st.quoting) { st.quoting = 0; setStatus(solRefusal(e), 'bad'); } }
    paint();
  }, 300);
}

async function trade() {
  if (!solWallet.account) { await solConnect(setStatus); paint(); return; }
  const amt = parseAmount(el.t.amount.value, inDec()); if (!amt) return;
  const sell = st.side === 'sell';
  st.busy = true; paint();
  try {
    // Price again against the latest pool state, then send at once.
    setStatus('Checking the price…');
    await loadPool();
    const q = await quoteNow(amt);
    const owner = new PublicKey(solWallet.account);
    const tx = await st.client.pool.swap2({ owner, pool: st.poolPk, swapBaseForQuote: sell, referralTokenAccount: null, swapMode: SwapMode.ExactIn, amountIn: new BN(amt.toString()), minimumAmountOut: new BN(minOut(q.out, st.slip).toString()) });
    tx.feePayer = owner;
    const { blockhash, lastValidBlockHeight } = await st.conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    setStatus(`Confirm the trade in ${solWallet.name}…`);
    const [signed] = await solWallet.signAll([tx]);
    setStatus('Sent. Waiting for it to land…');
    const sig = await st.conn.sendRawTransaction(signed.serialize());
    const res = await st.conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (res.value.err) throw new Error('custom program error: ' + JSON.stringify(res.value.err));
    setStatus([`${sell ? 'Sold' : 'Bought'}. `, h('a', { href: ex('tx', sig), target: '_blank', rel: 'noopener noreferrer', text: 'View transaction ↗' })], 'ok');
    el.t.amount.value = ''; st.quote = null;
    await loadPool(); paintStats(); loadHolders();
  } catch (e) { console.error(e); setStatus(solRefusal(e), 'bad'); }
  st.busy = false;
  await balances(); paint();
}
