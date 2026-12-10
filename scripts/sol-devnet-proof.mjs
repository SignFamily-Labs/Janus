// Devnet proof for Janus on Solana (phase 1): Janus config key -> Bull coin -> buy -> sell -> fee split.
// Uses throwaway devnet keys only (free test SOL). Never point this at mainnet.
//   node scripts/sol-devnet-proof.mjs <keysDir>
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import BN from 'bn.js';
import fs from 'node:fs';
import path from 'node:path';
import {
  DynamicBondingCurveClient, buildCurveWithMarketCap, getCurrentPoint, deriveDbcPoolAddress,
  TokenType, TokenDecimal, TokenAuthorityOption, BaseFeeMode, CollectFeeMode, MigrationOption,
  MigrationFeeOption, MigratedCollectFeeMode, DammV2DynamicFeeMode, ActivationType, SwapMode,
} from '@meteora-ag/dynamic-bonding-curve-sdk';
import { dbcFeeShares, buildMetadata } from '../src/sol/sol-lib.mjs';

const RPC = 'https://api.devnet.solana.com';
const dir = process.argv[2];
if (!dir) throw new Error('usage: node scripts/sol-devnet-proof.mjs <keysDir>');
fs.mkdirSync(dir, { recursive: true });
const key = (n) => { const f = path.join(dir, n + '.json'); if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey])); return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f)))); };
const conn = new Connection(RPC, 'confirmed');
if (!(await conn.getGenesisHash())) throw new Error('no devnet');
const partner = key('partner'), creator = key('creator'), trader = key('trader');
const log = (...a) => console.log('·', ...a);
const sol = async (pk) => (await conn.getBalance(pk)) / LAMPORTS_PER_SOL;

const send = (tx, signers) => sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
// Only the partner key needs devnet SOL (from faucet.solana.com); it tops up the creator and trader.
async function fund(kp, want) {
  if ((await sol(kp.publicKey)) >= want) return;
  if (kp === partner) throw new Error(`Fund ${partner.publicKey.toBase58()} with ~1 devnet SOL at faucet.solana.com and rerun.`);
  if ((await sol(partner.publicKey)) < want + 0.05) throw new Error(`Partner ${partner.publicKey.toBase58()} is short of devnet SOL. Fund it at faucet.solana.com and rerun.`);
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: partner.publicKey, toPubkey: kp.publicKey, lamports: Math.round(want * LAMPORTS_PER_SOL) }));
  await send(tx, [partner]);
}

const client = new DynamicBondingCurveClient(conn, 'confirmed');
const { creatorPct } = dbcFeeShares();

// 1. Janus config key (one per pair; this is the SOL pair). Reused across runs.
const configKp = key('config-sol');
let config = await client.state.getPoolConfig(configKp.publicKey);
if (!config) {
  await fund(partner, 0.5);
  const curve = buildCurveWithMarketCap({
    token: { tokenType: TokenType.SPLToken, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: 9, tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: 1_000_000_000, leftover: 0 },
    fee: {
      baseFeeParams: { baseFeeMode: BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: 100, endingFeeBps: 100, numberOfPeriod: 0, totalDuration: 0 } },
      dynamicFeeEnabled: false, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: creatorPct, poolCreationFee: 0, enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: 100 },
    },
    liquidityDistribution: { partnerLiquidityPercentage: 0, partnerPermanentLockedLiquidityPercentage: 100 - creatorPct, creatorLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: creatorPct },
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: ActivationType.Timestamp,
    initialMarketCap: 30, migrationMarketCap: 400,   // in SOL; devnet values, mainnet curve is an open decision
  });
  const tx = await client.partner.createConfig2({ payer: partner.publicKey, config: configKp.publicKey, feeClaimer: partner.publicKey, leftoverReceiver: partner.publicKey, quoteMint: NATIVE_MINT, ...curve });
  log('config tx', await send(tx, [partner, configKp]));
  config = await client.state.getPoolConfig(configKp.publicKey);
}
log('config', configKp.publicKey.toBase58(), 'creator fee %', config.creatorTradingFeePercentage);

// 2. A Bull coin launched by the creator.
await fund(creator, 0.2);
const mintKp = Keypair.generate();
const meta = buildMetadata({ name: 'Janus Devnet Bull', symbol: 'JDB', image: 'https://janus-gamma.vercel.app/favicon.svg', side: 'bull' });
log('metadata side line:', meta.description);
const ptx = await client.creator.createPool({ baseMint: mintKp.publicKey, config: configKp.publicKey, name: meta.name, symbol: meta.symbol, uri: 'https://janus-gamma.vercel.app/devnet-meta.json', payer: creator.publicKey, poolCreator: creator.publicKey });
log('pool tx', await send(ptx, [creator, mintKp]));
const poolPk = deriveDbcPoolAddress(NATIVE_MINT, mintKp.publicKey, configKp.publicKey);
log('pool', poolPk.toBase58(), 'mint', mintKp.publicKey.toBase58());

// 3. A trader buys 0.1 SOL, then sells half.
await fund(trader, 0.3);
async function trade(sell, amountIn) {
  const pool = await client.state.getPool(poolPk);
  const point = await getCurrentPoint(conn, config.activationType);
  const q = client.pool.swapQuote2({ virtualPool: pool, config, swapBaseForQuote: sell, amountIn, slippageBps: 300, currentPoint: point, swapMode: SwapMode.ExactIn, hasReferral: false });
  const tx = await client.pool.swap2({ owner: trader.publicKey, pool: poolPk, swapBaseForQuote: sell, referralTokenAccount: null, swapMode: SwapMode.ExactIn, amountIn, minimumAmountOut: q.minimumAmountOut });
  const sig = await send(tx, [trader]);
  return { sig, out: q.outputAmount?.toString?.() ?? '?' };
}
const buy = await trade(false, new BN(0.1 * LAMPORTS_PER_SOL));
log('buy', buy.sig, 'tokens out', buy.out);
const ata = (await conn.getParsedTokenAccountsByOwner(trader.publicKey, { mint: mintKp.publicKey })).value[0];
const held = new BN(ata.account.data.parsed.info.tokenAmount.amount);
const sell = await trade(true, held.divn(2));
log('sell', sell.sig, 'lamports out', sell.out);

// 4. Fee split check.
const f = await client.state.getPoolFeeMetrics(poolPk);
const P = (x) => Number(x?.toString?.() ?? 0);
const partnerFee = P(f.current.partnerQuoteFee), creatorFee = P(f.current.creatorQuoteFee);
log('fees (lamports): partner', partnerFee, 'creator', creatorFee, 'creator share', ((creatorFee / (partnerFee + creatorFee)) * 100).toFixed(1) + '%');
log('progress to graduation', ((await client.state.getPoolQuoteTokenCurveProgress(poolPk)) * 100).toFixed(2) + '%');
console.log(JSON.stringify({ ok: true, config: configKp.publicKey.toBase58(), pool: poolPk.toBase58(), mint: mintKp.publicKey.toBase58(), partnerFee, creatorFee }));
