// Every Janus coin on Solana, read straight from chain: one program-account scan per Janus config key,
// one batched metadata read, one batched mint read. No indexer yet, so no 24h volume or price history.
import { Connection, PublicKey } from '@solana/web3.js';
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { h } from '../../site/js/common.js';
import { priceFromSqrt, SIDE_LABEL } from './sol-lib.mjs';
import { coinInfos } from './chain.mjs';

let ctx = null;
export async function solContext() {
  if (ctx) return ctx;
  const cfg = await fetch('/sol.json').then((r) => r.json());
  const conn = new Connection(cfg.rpc, 'confirmed');
  ctx = { cfg, conn, client: new DynamicBondingCurveClient(conn, 'confirmed') };
  return ctx;
}

const SOL = 1e9;
let pending = null;
export function janusCoins({ fresh = false } = {}) {
  if (fresh) pending = null;
  pending ??= load().catch((e) => { pending = null; throw e; });
  return pending;
}

async function load() {
  const { cfg, conn, client } = await solContext();
  const keys = Object.values(cfg.configs);
  const [configs, pools] = await Promise.all([
    Promise.all(keys.map((k) => client.state.getPoolConfig(k))),
    Promise.all(keys.map((k) => client.state.getPoolsByConfig(k))),
  ]);
  const byKey = Object.fromEntries(keys.map((k, i) => [k, configs[i]]));
  const list = pools.flat().map((p) => ({ pk: p.publicKey, ps: p.account.poolState ?? p.account }));
  if (!list.length) return [];
  const mints = list.map((x) => x.ps.baseMint);
  const [infos, mintAccs] = await Promise.all([coinInfos(conn, mints), conn.getMultipleParsedAccounts(mints)]);
  return list.map(({ pk, ps }, i) => {
    const c = byKey[ps.config.toBase58()];
    const dec = c.tokenDecimal;
    const supply = Number(mintAccs.value[i]?.data?.parsed?.info?.supply ?? 0) / 10 ** dec;
    const price = priceFromSqrt(ps.sqrtPrice, dec, 9);
    const raised = Number(ps.quoteReserve.toString()) / SOL, goal = Number(c.migrationQuoteThreshold.toString()) / SOL;
    return {
      ...infos[i], pool: pk.toBase58(), creator: ps.creator.toBase58(),
      launchedAt: Number(c.activationType) === 1 ? Number(ps.activationPoint.toString()) * 1000 : null,
      order: Number(ps.activationPoint.toString()),
      price, mcap: price * supply, raised, goal, progress: goal ? Math.min(1, raised / goal) : 0,
      graduated: Number(ps.isMigrated) === 1,
      creatorFee: Number(ps.creatorQuoteFee.toString()) / SOL, creatorBaseFee: ps.creatorBaseFee.toString(), creatorQuoteFee: ps.creatorQuoteFee.toString(),
    };
  }).sort((a, b) => b.order - a.order);
}

// The first coin launched on each side stays its founder for good.
export function founders(coins) {
  const out = {};
  for (const side of ['bull', 'bear']) out[side] = coins.filter((c) => c.side === side).sort((a, b) => a.order - b.order)[0] ?? null;
  return out;
}

export function sideTotals(coins) {
  const out = { bull: { count: 0, raised: 0, mcap: 0 }, bear: { count: 0, raised: 0, mcap: 0 } };
  for (const c of coins) { const s = out[c.side]; if (!s) continue; s.count++; s.raised += c.raised; s.mcap += c.mcap; }
  return out;
}

// ---- shared bits of UI

export const coinHref = (c) => '/coin?pool=' + c.pool;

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
