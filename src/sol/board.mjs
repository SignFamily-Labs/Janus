// Every Janus coin on Solana, read straight from chain. Janus coins are the ones whose creator-fee sharing
// config lists Janus first at 10%, the burn wallet at 30% and the creator at 60%, locked. One filtered scan
// finds them; then one batched read each for curves and mints. No indexer yet, so no 24h volume or history.
import { Connection } from '@solana/web3.js';
import { OnlinePumpSdk } from '@pump-fun/pump-sdk';
import { h } from '../../site/js/common.js';
import { SIDE_LABEL } from './sol-lib.mjs';
import { loadJanusCoins } from './coins-lib.mjs';

// Reads and sends go through the site's own /api/sol/rpc (a private RPC whose key stays on the server);
// live confirmations use the public websocket, since the site's functions can't hold one open.
export function rpcConnection(cfg, opts = 'confirmed') {
  const o = typeof opts === 'string' ? { commitment: opts } : opts;
  if (!cfg.proxy) return new Connection(cfg.rpc, o);
  return new Connection(new URL(cfg.proxy, location.origin).href, { ...o, wsEndpoint: cfg.rpc.replace(/^http/, 'ws') });
}

// Send a signed transaction and wait for it, by asking the RPC every half-second (the public websocket can lag by
// seconds). Re-sends every 2 s until it lands, which helps when the network is busy. Returns { sig, slot }.
// The time stamp (recent blockhash) a transaction is built on, with the slot it was read at: sending waits for a
// server that has reached that slot, so a server running behind can't refuse it as unknown.
export async function latestBlockhash(conn) {
  const { value, context } = await conn.getLatestBlockhashAndContext('confirmed');
  return { ...value, minContextSlot: context.slot };
}

// Plain words when a signed transaction runs out of time; approvedIn: seconds the wallet took.
export function expiredText(approvedIn) {
  return approvedIn > 25
    ? `The approval took ${Math.round(approvedIn)} seconds, longer than the network allows (about 40 seconds on devnet, a minute on mainnet). Nothing was sent. Try again and approve right away.`
    : null;
}

// Build, then have the wallet sign. A transaction is valid for 150 blocks: about 40 s on devnet, a minute on
// mainnet. If the approval ran out the clock, build again with a fresh time stamp and ask once more, rather than
// send something that can't land. build(bh) returns the transactions; sign(txs) returns them signed.
// Returns { signed, bh }. onAgain(seconds) tells the visitor to approve again.
const LAND_MARGIN = 25; // blocks still needed after signing to send and land (about 6 s on devnet)
export async function signFresh(conn, build, sign, onAgain) {
  let approvedIn = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const bh = await latestBlockhash(conn);
    const txs = await build(bh);
    const asked = performance.now();
    const signed = await sign(txs);
    approvedIn = (performance.now() - asked) / 1000;
    const height = await conn.getBlockHeight('confirmed');
    if (height < bh.lastValidBlockHeight - LAND_MARGIN) return { signed, bh, approvedIn };
    if (attempt === 0) onAgain?.(approvedIn);
  }
  throw Object.assign(new Error('block height exceeded'), { approvedIn });
}

// The raw reason, small, under the plain message: enough to tell what went wrong when someone reports it.
export function errDetail(e) {
  const logs = e?.logs ?? e?.transactionLogs ?? [];
  const line = String(e?.message ?? e ?? '').split('\n').find((l) => l.trim() && !/^Simulation failed\.?$/.test(l.trim())) ?? '';
  const prog = [].concat(logs).find((l) => /Error|failed/i.test(l)) ?? '';
  const text = [line, prog].filter(Boolean).join(' · ').slice(0, 220);
  return text ? h('small', { class: 'errwhy', text: 'Details: ' + text }) : '';
}

export async function sendAndConfirm(conn, signed, { blockhash, lastValidBlockHeight, minContextSlot }) {
  const raw = signed.serialize();
  let sig;
  for (let i = 0; ; i++) {
    try { sig = await conn.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 0, minContextSlot }); break; }
    catch (e) { if (i >= 10 || !/context slot|Blockhash not found/i.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 400)); }
  }
  for (let i = 1; ; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const { value: [s], context } = await conn.getSignatureStatuses([sig]);
    if (s?.err) throw Object.assign(new Error('custom program error: ' + JSON.stringify(s.err)), { sig });
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return { sig, slot: s.slot ?? context.slot };
    if (i % 4 === 0) {
      if ((await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) throw new Error('block height exceeded');
      conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
  }
}

let ctx = null;
export async function solContext() {
  if (ctx) return ctx;
  const cfg = await fetch('/sol.json').then((r) => r.json());
  const conn = rpcConnection(cfg, 'confirmed');
  const sdk = new OnlinePumpSdk(conn);
  ctx = { cfg, conn, sdk, global: null };
  return ctx;
}
export async function pumpGlobal() {
  const c = await solContext();
  c.global ??= await c.sdk.fetchGlobal();
  return c.global;
}

let pending = null;
export function janusCoins({ fresh = false } = {}) {
  if (fresh) pending = null;
  pending ??= load().catch((e) => { pending = null; throw e; });
  return pending;
}

async function load() {
  const { cfg, conn } = await solContext();
  return loadJanusCoins(conn, cfg, await pumpGlobal());
}

// The first coin launched on each side stays its founder for good.
export function founders(coins) {
  const out = {};
  for (const side of ['bull', 'bear']) out[side] = coins.filter((c) => c.side === side).sort((a, b) => (a.order || Infinity) - (b.order || Infinity))[0] ?? null;
  return out;
}

export function sideTotals(coins) {
  const out = { bull: { count: 0, raised: 0, mcap: 0 }, bear: { count: 0, raised: 0, mcap: 0 } };
  // In SOL: a stock-paired coin counts at its stock's live price (and not at all while that has none).
  for (const c of coins) { const s = out[c.side]; if (!s) continue; s.count++; s.raised += c.raisedSol ?? 0; s.mcap += c.mcapSol ?? 0; }
  return out;
}

// ---- shared bits of UI

export const coinHref = (c) => '/coin?mint=' + c.mint;

export function solAvatar(c, size) {
  const box = h('span', { class: 'av' });
  if (size) box.style.width = box.style.height = size + 'px';
  if (c.image) box.append(h('img', { src: c.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }));
  else box.textContent = (c.symbol ?? '?').slice(0, 2).toUpperCase();
  return box;
}

export function sideBadge(side, extra = '') {
  if (side === 'bull' || side === 'bear') return h('span', { class: 'badge ' + side, text: (side === 'bull' ? '▲ ' : '▼ ') + (extra || SIDE_LABEL[side]) });
  return h('span', { class: 'badge none', text: 'No side' });
}

// Amounts in SOL, or in a coin's stock pair (unit 'NVDAx' etc.): compact and readable at any size.
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
export function fmtSol(n, unit = 'SOL') {
  if (n == null || Number.isNaN(n)) return 'n/a';
  const u = ' ' + unit;
  if (n === 0) return '0' + u;
  if (n >= 10000) return compact.format(n) + u;
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + u;
  if (n >= 0.001) return n.toLocaleString('en-US', { maximumFractionDigits: 4 }) + u;
  return n.toPrecision(2) + u;
}
export const fmtPct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
