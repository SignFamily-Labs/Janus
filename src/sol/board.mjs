// Every Janus coin on Solana, read straight from chain. Janus coins are the ones whose creator-fee sharing
// config lists Janus first at 10%, the burn wallet at 30% and the creator at 60%, locked. One filtered scan
// finds them; then one batched read each for curves and mints. No indexer yet, so no 24h volume or history.
import { Connection, PublicKey } from '@solana/web3.js';
import { OnlinePumpSdk, PUMP_SDK, PUMP_FEE_PROGRAM_ID, bondingCurvePda, canonicalPumpPoolPda } from '@pump-fun/pump-sdk';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { h } from '../../site/js/common.js';
import { SIDE_LABEL, SHARE_OFFSET, janusCreator, curveStats } from './sol-lib.mjs';
import { coinInfos } from './chain.mjs';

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

// Launch time of a coin: the block time of the oldest transaction on its sharing config (made in the launch).
const born = new Map();
async function launchedAt(conn, cfgPk) {
  const k = cfgPk.toBase58();
  if (!born.has(k)) born.set(k, conn.getSignaturesForAddress(cfgPk, { limit: 1000 }).then((s) => (s.at(-1)?.blockTime ?? 0) * 1000).catch(() => 0));
  return born.get(k);
}

async function load() {
  const { cfg, conn } = await solContext();
  const [global, accts] = await Promise.all([pumpGlobal(),
    conn.getProgramAccounts(PUMP_FEE_PROGRAM_ID, { filters: [{ memcmp: { offset: SHARE_OFFSET, bytes: cfg.janus } }] })]);
  const list = [];
  for (const { pubkey, account } of accts) {
    let sc; try { sc = PUMP_SDK.decodeSharingConfig(account); } catch { continue; }
    const creator = janusCreator(sc, cfg);
    if (creator) list.push({ cfgPk: pubkey, mint: sc.mint, creator });
  }
  if (!list.length) return [];
  const mints = list.map((x) => x.mint);
  const [curves, infos, times] = await Promise.all([
    conn.getMultipleAccountsInfo(mints.map((m) => bondingCurvePda(m))),
    coinInfos(conn, mints),
    Promise.all(list.map((x) => launchedAt(conn, x.cfgPk))),
  ]);
  const decoded = curves.map((a) => (a ? PUMP_SDK.decodeBondingCurve(a) : null));
  const pools = await graduatedPools(conn, mints, decoded);
  return list.map((x, i) => {
    if (!decoded[i]) return null;
    const stats = curveStats(decoded[i], global), p = pools[i];
    // After graduation the curve is empty: price and market cap come from the pool.
    if (p) Object.assign(stats, { price: p.price, mcap: p.price * stats.supply, raised: p.sol, pool: true });
    return { ...infos[i], ...stats, creator: x.creator, sharingConfig: x.cfgPk.toBase58(), launchedAt: times[i] || null, order: times[i] || 0 };
  }).filter(Boolean).sort((a, b) => b.order - a.order);
}

// Pool reserves for the coins whose curve is complete (one batched read). Coins made by create_v2 are Token-2022.
async function graduatedPools(conn, mints, curves) {
  const idx = curves.map((c, i) => (c?.complete ? i : -1)).filter((i) => i >= 0);
  const out = new Array(mints.length).fill(null);
  if (!idx.length) return out;
  const keys = idx.flatMap((i) => { const pool = canonicalPumpPoolPda(mints[i]); return [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID].map((tp) => getAssociatedTokenAddressSync(mints[i], pool, true, tp)).concat(getAssociatedTokenAddressSync(NATIVE_MINT, pool, true, TOKEN_PROGRAM_ID)); });
  const accs = (await conn.getMultipleParsedAccounts(keys)).value;
  idx.forEach((i, j) => {
    const amt = (a) => Number(a?.data?.parsed?.info?.tokenAmount?.amount ?? 0);
    const base = amt(accs[3 * j]) || amt(accs[3 * j + 1]), sol = amt(accs[3 * j + 2]);
    if (base && sol) out[i] = { price: (sol / 1e9) / (base / 1e6), sol: sol / 1e9 };
  });
  return out;
}

// The first coin launched on each side stays its founder for good.
export function founders(coins) {
  const out = {};
  for (const side of ['bull', 'bear']) out[side] = coins.filter((c) => c.side === side).sort((a, b) => (a.order || Infinity) - (b.order || Infinity))[0] ?? null;
  return out;
}

export function sideTotals(coins) {
  const out = { bull: { count: 0, raised: 0, mcap: 0 }, bear: { count: 0, raised: 0, mcap: 0 } };
  for (const c of coins) { const s = out[c.side]; if (!s) continue; s.count++; s.raised += c.raised; s.mcap += c.mcap; }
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

// SOL amounts: compact and readable at any size.
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
export function fmtSol(n) {
  if (n == null || Number.isNaN(n)) return 'n/a';
  if (n === 0) return '0 SOL';
  if (n >= 10000) return compact.format(n) + ' SOL';
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' SOL';
  if (n >= 0.001) return n.toLocaleString('en-US', { maximumFractionDigits: 4 }) + ' SOL';
  return n.toPrecision(2) + ' SOL';
}
export const fmtPct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
