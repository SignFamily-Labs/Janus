// Server side of the scoreboard and the price charts: connects to the private RPC and keeps results briefly, so
// many visitors cost one chain read. Bundled into api/_gen/server.mjs for the Vercel functions; the local dev
// server imports it directly.
import { Connection, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { OnlinePumpSdk, PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda, feeSharingConfigPda } from './pump.mjs';
import { upstreamFor } from './rpc-lib.mjs';
import { buildScore, sigsSince, readTxs } from './score-lib.mjs';
import { parseTrade } from './trades-lib.mjs';
import { tradeEventsFor } from './trade-events.mjs';
import { isPubkey, janusCreator } from './sol-lib.mjs';
import { SOL_CONFIG as cfg } from './sol-config.mjs';

let global = null;
const connect = (env) => new Connection(upstreamFor(env, env.SOL_NET ?? cfg.net), 'confirmed');
async function pumpGlobal(conn) { global ??= await new OnlinePumpSdk(conn).fetchGlobal(); return global; }

// ---- scoreboard (a minute fresh)
const SCORE_MS = 60_000;
let last = null, running = null;
export async function scoreNow(env = process.env) {
  if (last && Date.now() - last.at < SCORE_MS) return last;
  running ??= (async () => {
    const conn = connect(env);
    last = await buildScore({ conn, cfg, global: await pumpGlobal(conn), PublicKey });
    return last;
  })().finally(() => { running = null; });
  return running;
}

// ---- a coin's trade history for its chart (15 s fresh). Janus coins only, so nobody can spend the RPC on others.
const CHART_MS = 15_000, CHART_KEEP = 300;
const charts = new Map(), chartRuns = new Map();
export class NotJanus extends Error { constructor() { super('Not a Janus coin'); this.code = 'NOT_JANUS'; } }

export async function chartNow(mintStr, env = process.env) {
  if (!isPubkey(mintStr)) throw new NotJanus();
  const hit = charts.get(mintStr);
  if (hit && Date.now() - hit.at < CHART_MS) return hit;
  if (!chartRuns.has(mintStr)) chartRuns.set(mintStr, readChart(mintStr, env).then((d) => {
    charts.delete(mintStr); charts.set(mintStr, d);
    if (charts.size > CHART_KEEP) charts.delete(charts.keys().next().value);
    return d;
  }).finally(() => chartRuns.delete(mintStr)));
  return chartRuns.get(mintStr);
}

async function readChart(mintStr, env) {
  const conn = connect(env), mint = new PublicKey(mintStr);
  const curvePk = bondingCurvePda(mint);
  const [scAcc, curveAcc] = await conn.getMultipleAccountsInfo([feeSharingConfigPda(mint), curvePk]);
  let sc = null; try { sc = scAcc && PUMP_SDK.decodeSharingConfig(scAcc); } catch { /* not a sharing config */ }
  if (!sc || !curveAcc || !janusCreator(sc, cfg)) throw new NotJanus();
  const curve = PUMP_SDK.decodeBondingCurve(curveAcc), g = await pumpGlobal(conn);
  const n = (x) => Number(String(x ?? 0));
  const supply = n(curve.tokenTotalSupply) / 1e6;
  const poolPk = curve.complete ? canonicalPumpPoolPda(mint) : null;
  const poolSolVault = poolPk ? getAssociatedTokenAddressSync(NATIVE_MINT, poolPk, true, TOKEN_PROGRAM_ID).toBase58() : null;
  const venues = await Promise.all([curvePk, poolPk].filter(Boolean).map((a) => sigsSince(conn, a, 0, { all: true })));
  const sigs = [...new Set(venues.flatMap((v) => v.sigs))];
  const txs = await readTxs(conn, sigs);
  const opts = { mint: mintStr, curve: curvePk.toBase58(), poolSolVault, events: tradeEventsFor({ mint: mintStr, poolPk: poolPk?.toBase58() ?? null }) };
  const trades = txs.map((tx) => parseTrade(tx, opts)).filter((t) => t && t.price != null)
    .map((t) => ({ sig: t.sig, time: t.time, price: t.price, side: t.side, launch: t.launch, sol: t.sol.toString(), trader: t.trader }));
  // The price before the first trade: the curve's starting reserves, at launch time (when the history reaches it).
  const s0 = n(curve.initialVirtualQuoteReserves) || n(g.initialVirtualSolReserves), t0 = n(g.initialVirtualTokenReserves);
  const curveHist = venues[0];
  const start = curveHist.complete && curveHist.first && t0 ? { t: curveHist.first, price: (s0 / 1e9) / (t0 / 1e6) } : null;
  return { at: Date.now(), mint: mintStr, supply, graduated: !!curve.complete, start, complete: venues.every((v) => v.complete), trades };
}
