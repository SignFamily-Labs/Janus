// The buyback & burn bot. Server only: it signs with the burn wallet (and, for $JANUS, the rewards wallet), whose keys
// live in the host's settings and nowhere else. One run, once a day:
//   1. pay out every Janus coin's waiting creator fees (anyone may; the locked split sends 30% to the burn wallet)
//   2. $JANUS only: split the rewards wallet's SOL 10 / 35 / 15 to buyback, community pot and treasury
//   3. read the books from chain (burn-lib), and for each coin past its first 24 h with 0.01 SOL or more waiting:
//      buy that coin with its own SOL, in up to three buys, then burn everything bought and close the account.
//      A stock-paired coin's fees arrive in its stock, and the bot buys that coin with that stock (minimums at the
//      stock's live price in SOL); network fees still come from the wallet's SOL.
// Every buyback and burn carries a public memo naming its coin, which is how the ledger ties it back.
import BN from 'bn.js';
import { PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { NATIVE_MINT, getAssociatedTokenAddressSync, createBurnCheckedInstruction, createCloseAccountInstruction } from '@solana/spl-token';
import { PUMP_SDK, OnlinePumpSdk } from './pump.mjs';
import { getBuyTokenAmountFromSolAmount, creatorVaultPda } from '@pump-fun/pump-sdk';
import { pairByKey } from './pairs.mjs';
import { loadBotCoins } from './coins-lib.mjs';
import { sigsSince, readTxs } from './score-lib.mjs';
import { readLedger, planBuyback, splitRewards, MEMO, RULES } from './burn-lib.mjs';

const RESERVE = 5_000_000n; // the bot keeps 0.005 SOL in each wallet for network fees and a token account's rent
const SLIP = 3; // percent, for buybacks

const memo = (signer, text) => new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text) });
// luts: lookup tables, for the longer stock-pair transactions (then sent as a v0 transaction).
export async function send(conn, kp, ixs, cu = 400_000, luts = null) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const all = [ComputeBudgetProgram.setComputeUnitLimit({ units: cu }), ...ixs];
  let tx;
  if (luts) { tx = new VersionedTransaction(new TransactionMessage({ payerKey: kp.publicKey, recentBlockhash: blockhash, instructions: all }).compileToV0Message(luts)); tx.sign([kp]); }
  else { tx = new Transaction({ feePayer: kp.publicKey, recentBlockhash: blockhash }).add(...all); tx.sign(kp); }
  // Confirm by polling (no websocket needed), sending again every few seconds until it lands or expires.
  const raw = tx.serialize(), sig = await conn.sendRawTransaction(raw, { maxRetries: 0 });
  for (let i = 0; ; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw Object.assign(new Error('Transaction failed: ' + JSON.stringify(st.err)), { sig });
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
    if ((await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) throw Object.assign(new Error('Expired before it landed'), { sig });
    if (i % 2 === 1) await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
  }
}

// The run's receipt: a memo from the burn wallet with the day and what was done (counts only), so the public books
// show the bot ran on a day with nothing to buy. About 0.000005 SOL a day. Never throws: a receipt is not worth a failed run.
export async function runReceipt(conn, kp, stage, day, counts) {
  const text = `janus:run${stage === 2 ? '2' : ''} ${day}` + Object.entries(counts).map(([k, v]) => ` ${k}=${Number(v) | 0}`).join('');
  return send(conn, kp, [memo(kp.publicKey, text)], 20_000).catch(() => null);
}

// The wallet addresses the books are kept for (public), from the site settings.
export const walletsOf = (cfg) => ({ burn: cfg.burn, rewards: cfg.rewards ?? null, pot: cfg.pot ?? null, treasury: cfg.treasury ?? cfg.janus, team: cfg.team ?? null });

// Read the books: every transaction on the burn and rewards wallets, through burn-lib. Shared with the public page.
export async function ledgerNow({ conn, cfg, coins }) {
  const w = walletsOf(cfg), addrs = [w.burn, w.rewards, w.team].filter(Boolean);
  const sigs = [...new Set((await Promise.all(addrs.map((a) => sigsSince(conn, new PublicKey(a), 0, { all: true })))).flatMap((x) => x.sigs))];
  const txs = (await readTxs(conn, sigs)).filter(Boolean);
  const stocks = Object.fromEntries(coins.filter((c) => c.pair && c.pair !== 'SOL').map((c) => [c.mint, c.quoteMint]));
  return readLedger(txs, { mints: coins.map((c) => c.mint), wallets: w, janusMint: cfg.janusMint ?? null, stocks });
}

const stockOf = (c) => { const p = c.pair && c.pair !== 'SOL' ? pairByKey(c.pair) : null; return p ? { p, mint: new PublicKey(p.mint), program: new PublicKey(p.program) } : null; };
const tableOf = async (conn, cfg) => (cfg.lut ? [(await conn.getAddressLookupTable(new PublicKey(cfg.lut))).value].filter(Boolean) : []);
// The burn wallet's balance of a coin's stock (smallest unit).
async function stockBalance(conn, owner, s) {
  const r = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(s.mint, owner, true, s.program)).catch(() => null);
  return BigInt(r?.value?.amount ?? 0);
}

async function payOut(conn, sdk, kp, c, cfg) {
  const mint = new PublicKey(c.mint), s = stockOf(c);
  if (s) {
    // The program's minimum check reads SOL only; a stock coin pays out whenever fees wait on its curve (v3 trades
    // keep the creator fee there) or in its creator vault's stock account (other trades), or once it has graduated.
    const vault = await stockBalance(conn, creatorVaultPda(new PublicKey(c.sharingConfig)), s);
    if (!(Number(c.curveCreatorFee ?? 0) > 0) && vault === 0n && !c.graduated) return null;
    const res = await sdk.buildDistributeCreatorFeesInstructions(mint, { payer: kp.publicKey, quoteMint: s.mint, quoteTokenProgram: s.program });
    return send(conn, kp, res.instructions, 400_000, await tableOf(conn, cfg));
  }
  const min = await sdk.getMinimumDistributableFee(mint, kp.publicKey).catch(() => null);
  if (min && !min.canDistribute) return null;
  const res = await sdk.buildDistributeCreatorFeesInstructions(mint, { payer: kp.publicKey });
  return send(conn, kp, res.instructions);
}

// The instructions to buy coin c with `amount` of its pair (lamports, or the stock's smallest unit), for `user`.
// Returns { ixs, stock } (stock: the trade needs the lookup table).
export async function buyIxs(conn, sdk, user, c, amount, tokenProgram) {
  const mint = new PublicKey(c.mint), s = stockOf(c);
  if (s) {
    // On the curve: spend exactly the amount (v3, fees included), at least the quoted coins less slippage; in the
    // pool: through the coin's pool against the stock.
    const amountIn = new BN(amount.toString());
    if (c.poolPk) {
      const hops = await sdk.resolveMultiHopRoute([s.mint, mint], 'buy');
      const out = BigInt((await sdk.simulateMultiHopSwap({ user, hops, side: 'buy', amountIn })).toString());
      return { stock: true, ixs: await PUMP_SDK.multiHopSwapInstructions({ user, hops, side: 'buy', amountIn, minAmountOut: new BN(((out * BigInt(100 - SLIP)) / 100n).toString()) }) };
    }
    const [global, feeConfig, st] = await Promise.all([sdk.fetchGlobal(), sdk.fetchFeeConfig(), sdk.fetchBuyState(mint, user, tokenProgram, s.mint)]);
    const coins = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: amountIn, quoteMint: st.bondingCurve.quoteMint });
    return { stock: true, ixs: await PUMP_SDK.buyExactQuoteInV3Instructions({ bondingCurve: st.bondingCurve, associatedUserAccountInfo: st.associatedUserAccountInfo, mint, user, amount: coins, quoteAmount: amountIn, slippage: SLIP, tokenProgram, quoteTokenProgram: s.program }) };
  }
  if (c.poolPk) {
    const hops = await sdk.resolveMultiHopRoute([NATIVE_MINT, mint], 'buy');
    const out = BigInt((await sdk.simulateMultiHopSwap({ user, hops, side: 'buy', amountIn: new BN(amount.toString()) })).toString());
    return { stock: false, ixs: await PUMP_SDK.multiHopSwapInstructions({ user, hops, side: 'buy', amountIn: new BN(amount.toString()), minAmountOut: new BN(((out * BigInt(100 - SLIP)) / 100n).toString()) }) };
  }
  // On the curve the buy names the tokens and caps the SOL; budget below the cap so slippage can't overspend.
  const budget = (amount * 100n) / BigInt(100 + SLIP);
  const [global, feeConfig, st] = await Promise.all([sdk.fetchGlobal(), sdk.fetchFeeConfig().catch(() => null), sdk.fetchBuyState(mint, user, tokenProgram)]);
  const coins = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: new BN(budget.toString()), quoteMint: NATIVE_MINT });
  return { stock: false, ixs: await PUMP_SDK.buyInstructions({ global, bondingCurveAccountInfo: st.bondingCurveAccountInfo, bondingCurve: st.bondingCurve, associatedUserAccountInfo: st.associatedUserAccountInfo, mint, user, amount: coins, solAmount: new BN(budget.toString()), slippage: SLIP, tokenProgram }) };
}

// One buyback: lamports is in the coin's pair (the stock, for a stock coin).
async function buyOnce(conn, sdk, kp, c, lamports, tokenProgram, cfg) {
  const { ixs, stock } = await buyIxs(conn, sdk, kp.publicKey, c, lamports, tokenProgram);
  const note = memo(kp.publicKey, 'janus:buyback ' + c.mint);
  return stock ? send(conn, kp, [...ixs, note], 400_000, await tableOf(conn, cfg)) : send(conn, kp, [...ixs, note], c.poolPk ? 400_000 : 300_000);
}

// Burn everything kp holds of coin c and close the account. note: the public memo (the burn wallet's by default).
export async function burnAll(conn, kp, c, tokenProgram, note = 'janus:burn ' + c.mint) {
  const mint = new PublicKey(c.mint), ata = getAssociatedTokenAddressSync(mint, kp.publicKey, false, tokenProgram);
  const acc = await conn.getParsedAccountInfo(ata);
  const amt = BigInt(acc.value?.data?.parsed?.info?.tokenAmount?.amount ?? 0);
  if (!amt) return null;
  return send(conn, kp, [createBurnCheckedInstruction(ata, mint, kp.publicKey, amt, 6, [], tokenProgram), createCloseAccountInstruction(ata, kp.publicKey, kp.publicKey, [], tokenProgram), memo(kp.publicKey, note)], 100_000);
}
export { memo, stockOf, tableOf };

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// One daily run. keys: { burn: Keypair, rewards?: Keypair }. dry: plan only, send nothing. Returns a report.
export async function runBot({ conn, cfg, keys, now = Date.now(), dry = false, only = null, rules = RULES, gapMs = [2000, 8000], log = () => {} }) {
  const sdk = new OnlinePumpSdk(conn), w = walletsOf(cfg), report = { paid: [], split: null, buys: [], burns: [], skipped: [], errors: [] };
  if (keys.burn.publicKey.toBase58() !== w.burn) throw new Error('The burn key does not match the burn wallet in the settings.');
  // only: limit a run to some mints (tests use their own coins).
  const all = await loadBotCoins(conn, cfg, await sdk.fetchGlobal()), coins = only ? all.filter((c) => only.includes(c.mint)) : all;
  const fail = (step, c, e) => { report.errors.push({ step, mint: c?.mint ?? null, error: String(e?.message ?? e).slice(0, 200) }); log('✗', step, c?.symbol ?? '', String(e?.message ?? e).slice(0, 160)); };

  // 1) payouts
  for (const c of coins) {
    if (dry) continue;
    try { const sig = await payOut(conn, sdk, keys.burn, c, cfg); if (sig) { report.paid.push({ mint: c.mint, sig }); log('paid out', c.symbol, sig); } }
    catch (e) { fail('payout', c, e); }
  }

  // 2) $JANUS's rewards wallet: 40 / 35 / 25 of what $JANUS's fees paid in
  if (keys.rewards && w.rewards && cfg.janusMint && w.pot) {
    if (keys.rewards.publicKey.toBase58() !== w.rewards) throw new Error('The rewards key does not match the rewards wallet in the settings.');
    // Split only what came in as $JANUS fees and isn't split yet (not the wallet's float), capped by its balance.
    const { rewards } = await ledgerNow({ conn, cfg, coins: all });
    const done = rewards.split.reduce((t, x) => t + x.buyback + x.pot + x.treasury, 0n);
    const bal = BigInt(await conn.getBalance(keys.rewards.publicKey)), room = bal > RESERVE ? bal - RESERVE : 0n;
    const pending = rewards.in - done < room ? rewards.in - done : room;
    const s = splitRewards(pending > 0n ? pending : 0n);
    report.rewardsWaiting = String(pending > 0n ? pending : 0n);
    if (pending >= rules.minLamports && !dry) {
      try {
        const from = keys.rewards.publicKey, to = (a, l) => SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(a), lamports: l });
        const sig = await send(conn, keys.rewards, [to(w.burn, s.buyback), to(w.pot, s.pot), to(w.treasury, s.treasury), memo(from, 'janus:split')], 50_000);
        report.split = { sig, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, String(v)])) }; log('split rewards', sig);
      } catch (e) { fail('split', null, e); }
    }
  }

  // 3) buybacks and burns, coin by coin, never spending more than the coin earned or the wallet's float
  const { coins: books } = await ledgerNow({ conn, cfg, coins: all });
  let wallet = BigInt(await conn.getBalance(keys.burn.publicKey));
  for (const c of coins) {
    const b = books[c.mint], s = stockOf(c);
    // What this coin may spend: its own waiting amount, capped by what the wallet holds (SOL less the reserve, or the
    // stock). A stock coin also needs the SOL reserve for network fees.
    const room = s ? (wallet > RESERVE ? await stockBalance(conn, keys.burn.publicKey, s) : 0n) : wallet - RESERVE;
    const avail = b ? (b.available < room ? b.available : room) : 0n;
    const solPerUnit = s ? (c.rate == null ? null : c.rate / 10 ** s.p.decimals) : undefined;
    const plan = planBuyback({ firstTradeAt: c.launchedAt, available: avail > 0n ? avail : 0n, now, rules, janus: c.mint === cfg.janusMint, solPerUnit });
    const mintAcc = await conn.getAccountInfo(new PublicKey(c.mint));
    const tokenProgram = mintAcc.owner;
    if (!plan.ok) { report.skipped.push({ mint: c.mint, symbol: c.symbol, why: plan.why, waiting: String(b?.available ?? 0n) }); }
    else if (!dry) {
      for (const lamports of plan.buys) {
        try { const sig = await buyOnce(conn, sdk, keys.burn, c, lamports, tokenProgram, cfg); report.buys.push({ mint: c.mint, sig, lamports: String(lamports), pair: c.pair ?? 'SOL' }); log('bought', c.symbol, Number(lamports) / 10 ** (c.decimals ?? 9), c.pair ?? 'SOL', sig); }
        catch (e) { fail('buyback', c, e); break; }
        await pause(gapMs[0] + Math.random() * (gapMs[1] - gapMs[0]));
      }
    } else report.buys.push({ mint: c.mint, symbol: c.symbol, plan: plan.buys.map(String) });
    // Burn whatever the wallet holds of this coin, even from an earlier run that stopped halfway.
    if (!dry) {
      try { const sig = await burnAll(conn, keys.burn, c, tokenProgram); if (sig) { report.burns.push({ mint: c.mint, sig }); log('burned', c.symbol, sig); } }
      catch (e) { fail('burn', c, e); }
    }
    wallet = BigInt(await conn.getBalance(keys.burn.publicKey));
  }
  return report;
}
