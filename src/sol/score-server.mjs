// Server side of the scoreboard: connects to the private RPC and keeps the result for a minute, so many visitors
// cost one chain read. Used by api/sol/score.js and the local dev server.
import { Connection, PublicKey } from '@solana/web3.js';
import { OnlinePumpSdk } from '@pump-fun/pump-sdk';
import { upstreamFor } from './rpc-lib.mjs';
import { buildScore } from './score-lib.mjs';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../site/sol.json', import.meta.url), 'utf8'));

const FRESH_MS = 60_000;
let last = null, running = null, global = null;

export async function scoreNow(env = process.env) {
  if (last && Date.now() - last.at < FRESH_MS) return last;
  running ??= (async () => {
    const conn = new Connection(upstreamFor(env, env.SOL_NET ?? cfg.net), 'confirmed');
    global ??= await new OnlinePumpSdk(conn).fetchGlobal();
    last = await buildScore({ conn, cfg, global, PublicKey });
    return last;
  })().finally(() => { running = null; });
  return running;
}
