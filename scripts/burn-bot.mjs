// Run the buyback & burn bot by hand on devnet, with key files on this machine.
// Usage: node scripts/burn-bot.mjs <keysDir> [--dry] [--now=<ms>] [--only=<mint>,<mint>] [--min=<SOL>]  (--min lowers the 0.01 SOL minimum, for devnet tests)
// keysDir holds pump-burn.json and, for $JANUS, janus-rewards.json. Devnet keys only.
import fs from 'node:fs';
import { Connection, Keypair } from '@solana/web3.js';
import { SOL_CONFIG as cfg } from '../src/sol/sol-config.mjs';
import { runBot } from '../src/sol/burn-bot.mjs';
import { RULES } from '../src/sol/burn-lib.mjs';

const dir = process.argv[2]; if (!dir) throw new Error('usage: node scripts/burn-bot.mjs <keysDir> [--dry]');
const kp = (n) => { const f = dir.replace(/\/?$/, '/') + n + '.json'; return fs.existsSync(f) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f)))) : null; };
if (cfg.net !== 'devnet') throw new Error('This runner is for devnet only.');
const arg = (k) => process.argv.find((a) => a.startsWith('--' + k));
const now = arg('now=') ? Number(arg('now=').split('=')[1]) : Date.now();
const conn = new Connection(process.env.SOL_RPC_URL ?? 'https://api.devnet.solana.com', 'confirmed');
const report = await runBot({ conn, cfg, keys: { burn: kp('pump-burn'), rewards: kp('janus-rewards') }, now, dry: !!arg('dry'), rules: arg('min=') ? { ...RULES, minLamports: BigInt(Math.round(Number(arg('min=').split('=')[1]) * 1e9)) } : RULES, only: arg('only=') ? arg('only=').split('=')[1].split(',') : null, log: (...a) => console.log('·', ...a) });
console.log(JSON.stringify(report, null, 1));
