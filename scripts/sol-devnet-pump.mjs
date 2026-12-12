// Devnet proof: launch a coin through Janus's flow and check the creator fee pays out Janus 10 / burn 30 / creator 60.
// Throwaway devnet keys only; devnet SOL has no value. Usage: node scripts/sol-devnet-pump.mjs <keysDir>
// The keys dir needs a funded partner.json (faucet.solana.com); the other keys are made on first run.
import fs from 'node:fs';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, sendAndConfirmTransaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import BN from 'bn.js';
import { janusShares } from '../src/sol/sol-lib.mjs';
import { PUMP_SDK, OnlinePumpSdk, getBuyTokenAmountFromSolAmount, getSellSolAmountFromTokenAmount, feeSharingConfigPda, bondingCurvePda } from '@pump-fun/pump-sdk';

const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const online = new OnlinePumpSdk(conn);
const dir = (process.argv[2] ?? (() => { throw new Error('usage: node scripts/sol-devnet-pump.mjs <keysDir>'); })()).replace(/\/?$/, '/');
fs.mkdirSync(dir, { recursive: true });
const key = (n) => { const f = dir + n + '.json'; if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey])); return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f)))); };
const partner = key('partner'), creator = key('creator'), trader = key('trader');
const janus = key('pump-janus'), burn = key('pump-burn');
const bal = async (pk) => conn.getBalance(pk);
const send = (ixs, signers, cu = 400_000) => sendAndConfirmTransaction(conn, new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs), signers, { commitment: 'confirmed' });
const log = (...a) => console.log('·', ...a);

// Top-ups from the partner key, and rent floor for the two fee wallets.
const top = async (kp, want) => { const b = await bal(kp.publicKey); if (b < want) await send([SystemProgram.transfer({ fromPubkey: partner.publicKey, toPubkey: kp.publicKey, lamports: want - b })], [partner]); };
await top(creator, 0.12 * LAMPORTS_PER_SOL);
await top(trader, 0.2 * LAMPORTS_PER_SOL);
await top(janus, 0.002 * LAMPORTS_PER_SOL);
await top(burn, 0.002 * LAMPORTS_PER_SOL);

const global = await online.fetchGlobal();
const feeConfig = await online.fetchFeeConfig().catch(() => null);
const mint = Keypair.generate();
const devBuy = new BN(0.01 * LAMPORTS_PER_SOL);
const amount = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: devBuy, quoteMint: NATIVE_MINT });

// 1) Launch: create + dev buy + fee sharing config + shares, all in ONE transaction.
const shares = janusShares({ janus: janus.publicKey.toBase58(), burn: burn.publicKey.toBase58(), creator: creator.publicKey.toBase58() }).map((x) => ({ ...x, address: new PublicKey(x.address) }));
const createIxs = await PUMP_SDK.createV2AndBuyInstructions({ global, mint: mint.publicKey, name: 'Janus Proof', symbol: 'JPROOF', uri: 'https://janus-git-solana-signfamily-labs.vercel.app/devnet-meta.json', creator: creator.publicKey, user: creator.publicKey, amount, solAmount: devBuy, mayhemMode: false });
const cfgIx = await PUMP_SDK.createFeeSharingConfig({ creator: creator.publicKey, mint: mint.publicKey, pool: null });
const shareIx = await PUMP_SDK.updateFeeShares({ authority: creator.publicKey, mint: mint.publicKey, currentShareholders: [creator.publicKey], newShareholders: shares, bondingCurveComplete: false });
let launchSig, oneTx = true;
try { launchSig = await send([...createIxs, cfgIx, shareIx], [creator, mint], 600_000); }
catch (e) {
  oneTx = false; log('one-tx launch failed:', (e.message || '').slice(0, 300));
  launchSig = await send(createIxs, [creator, mint]);
  await send([cfgIx], [creator]);
  await send([shareIx], [creator]);
}
log('launched', mint.publicKey.toBase58(), oneTx ? '(create + buy + split in one tx)' : '(split in follow-up txs)', launchSig);

const cfgPda = feeSharingConfigPda(mint.publicKey);
const cfg = PUMP_SDK.decodeSharingConfig(await conn.getAccountInfo(cfgPda));
const curve = PUMP_SDK.decodeBondingCurve(await conn.getAccountInfo(bondingCurvePda(mint.publicKey)));
log('curve creator is the sharing config:', curve.creator.equals(cfgPda));
log('shares on chain:', cfg.shareholders.map((s) => `${s.address.toBase58().slice(0, 4)}…=${s.shareBps / 100}%`).join(' '), '| admin revoked:', cfg.adminRevoked);
log('supply (tokens):', (await conn.getTokenSupply(mint.publicKey)).value.uiAmountString);

// 2) A trader buys then sells everything, to make creator fees.
const before = { creator: await bal(creator.publicKey), burn: await bal(burn.publicKey), janus: await bal(janus.publicKey) };
for (let round = 0; round < 3; round++) {
  const bs = await online.fetchBuyState(mint.publicKey, trader.publicKey, TOKEN_2022_PROGRAM_ID);
  const sol = new BN(0.05 * LAMPORTS_PER_SOL);
  const amt = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: curve.tokenTotalSupply, bondingCurve: bs.bondingCurve, amount: sol, quoteMint: NATIVE_MINT });
  await send(await PUMP_SDK.buyInstructions({ global, ...bs, mint: mint.publicKey, user: trader.publicKey, amount: amt, solAmount: sol, slippage: 5, tokenProgram: TOKEN_2022_PROGRAM_ID }), [trader]);
  const ata = getAssociatedTokenAddressSync(mint.publicKey, trader.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const held = new BN((await conn.getTokenAccountBalance(ata)).value.amount);
  const ss = await online.fetchSellState(mint.publicKey, trader.publicKey, TOKEN_2022_PROGRAM_ID);
  const out = getSellSolAmountFromTokenAmount({ global, feeConfig, mintSupply: curve.tokenTotalSupply, bondingCurve: ss.bondingCurve, amount: held, quoteMint: NATIVE_MINT });
  await send(await PUMP_SDK.sellInstructions({ global, ...ss, mint: mint.publicKey, user: trader.publicKey, amount: held, solAmount: out, slippage: 5, tokenProgram: TOKEN_2022_PROGRAM_ID, mayhemMode: false }), [trader]);
  log(`round ${round + 1}: bought and sold 0.05 SOL`);
}

// 3) Pay the creator fee out to the three wallets (anyone can call this).
const dist = await online.buildDistributeCreatorFeesInstructions(mint.publicKey, { payer: trader.publicKey });
const distSig = await send(dist.instructions, [trader]);
const after = { creator: await bal(creator.publicKey), burn: await bal(burn.publicKey), janus: await bal(janus.publicKey) };
const d = Object.fromEntries(Object.keys(after).map((k) => [k, (after[k] - before[k]) / LAMPORTS_PER_SOL]));
const tot = d.creator + d.burn + d.janus;
log('distributed', distSig);
log('creator fee paid out (SOL):', JSON.stringify(d), '| total', tot.toFixed(9));
log('split %:', Object.entries(d).map(([k, v]) => `${k} ${(100 * v / tot).toFixed(1)}%`).join(', '));
log('volume 0.3 SOL → creator fee rate ≈', ((tot / 0.3) * 100).toFixed(3) + '%');
