// Jupiter Perps (the JLP-pool markets): the requests a Bear Side Treasury needs, a SOL short with USDC collateral.
// No official SDK: these are built from the program's on-chain IDL (anchor account 38GK1i4…, fetched 2026-12-13).
// Account addresses (PDAs) follow Jupiter's example code; the position rule was checked against all 235,939 SOL
// shorts on mainnet (every one matched). A request is carried out a few seconds later by Jupiter's keeper.
// USD amounts have 6 decimals.
import { PublicKey, TransactionInstruction, SystemProgram } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createHash } from 'node:crypto'; // server only (the bot)
import bs58 from 'bs58';

export const PERPS = new PublicKey('PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu');
export const JLP_POOL = new PublicKey('5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq');
export const SOL_CUSTODY = new PublicKey('7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz');
export const USDC_CUSTODY = new PublicKey('G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa');
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const SHORT = 2, INCREASE = 1, DECREASE = 2, MARKET = 0, TRIGGER = 1;

const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, PERPS)[0];
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const opt = (v, enc) => (v == null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), enc(v)]));
const bool = (v) => Buffer.from([v ? 1 : 0]);
const disc = (name) => createHash('sha256').update('global:' + name.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())).digest().subarray(0, 8);

export const perpetualsPda = () => pda([Buffer.from('perpetuals')]);
export const eventAuthority = () => pda([Buffer.from('__event_authority')]);
export const shortPositionPda = (owner) => pda([Buffer.from('position'), owner.toBuffer(), JLP_POOL.toBuffer(), SOL_CUSTODY.toBuffer(), USDC_CUSTODY.toBuffer(), Buffer.from([SHORT])]);
export const requestPda = (position, counter, change) => pda([Buffer.from('position_request'), position.toBuffer(), u64(counter), Buffer.from([change])]);

const acc = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
// The accounts every request shares, from pool to program (optional referral: none, given as the program itself).
const tail = (mint) => [acc(perpetualsPda()), acc(JLP_POOL)];
const end = (mint) => [acc(mint), acc(PERPS), acc(TOKEN_PROGRAM_ID), acc(ASSOCIATED_TOKEN_PROGRAM_ID), acc(SystemProgram.programId), acc(eventAuthority()), acc(PERPS)];

// Open or add to the SOL short: collateral (USDC units) from the owner's USDC account, sizeUsd of short exposure.
// minPrice: the lowest SOL price (USD, 6 decimals) the keeper may fill at.
export function increaseShort({ owner, sizeUsd, collateral, minPrice, counter }) {
  const position = shortPositionPda(owner), request = requestPda(position, counter, INCREASE);
  const data = Buffer.concat([disc('createIncreasePositionMarketRequest'), u64(sizeUsd), u64(collateral), Buffer.from([SHORT]), u64(minPrice), opt(null, u64), u64(counter)]);
  const [perp, pool] = tail();
  const [mint, , tp, atp, sys, ev, prog] = end(USDC_MINT);
  return new TransactionInstruction({ programId: PERPS, data, keys: [
    acc(owner, true, true), acc(getAssociatedTokenAddressSync(USDC_MINT, owner, true), true), perp, pool, acc(position, true), acc(request, true),
    acc(getAssociatedTokenAddressSync(USDC_MINT, request, true), true), acc(SOL_CUSTODY), acc(USDC_CUSTODY), mint, acc(PERPS), tp, atp, sys, ev, prog] });
}

// Take part of the short off at market (or all of it): the USDC comes back to the owner. maxPrice: the highest SOL
// price the keeper may close at.
export function decreaseShort({ owner, sizeUsd = 0, collateralUsd = 0, entire = false, maxPrice, counter }) {
  const position = shortPositionPda(owner), request = requestPda(position, counter, DECREASE);
  const data = Buffer.concat([disc('createDecreasePositionMarketRequest'), u64(collateralUsd), u64(sizeUsd), u64(maxPrice), opt(null, u64), opt(entire || null, bool), u64(counter)]);
  const [perp, pool] = tail();
  const [mint, , tp, atp, sys, ev, prog] = end(USDC_MINT);
  return new TransactionInstruction({ programId: PERPS, data, keys: [
    acc(owner, true, true), acc(getAssociatedTokenAddressSync(USDC_MINT, owner, true), true), perp, pool, acc(position), acc(request, true),
    acc(getAssociatedTokenAddressSync(USDC_MINT, request, true), true), acc(SOL_CUSTODY), acc(USDC_CUSTODY), mint, acc(PERPS), tp, atp, sys, ev, prog] });
}

// The hard stop: a standing order, kept on chain, that closes the whole short if SOL trades at or above stopPrice.
// oracles: { doves, pythnet } from the SOL custody account (custodyOracles).
export function stopShort({ owner, stopPrice, oracles, counter }) {
  const position = shortPositionPda(owner), request = requestPda(position, counter, DECREASE);
  const data = Buffer.concat([disc('createDecreasePositionRequest2'), u64(0), u64(0), Buffer.from([TRIGGER]), opt(null, u64), opt(null, u64), opt(stopPrice, u64), opt(true, bool), opt(true, bool), u64(counter)]);
  const [perp, pool] = tail();
  const [mint, , tp, atp, sys, ev, prog] = end(USDC_MINT);
  return new TransactionInstruction({ programId: PERPS, data, keys: [
    acc(owner, true, true), acc(getAssociatedTokenAddressSync(USDC_MINT, owner, true), true), perp, pool, acc(position), acc(request, true),
    acc(getAssociatedTokenAddressSync(USDC_MINT, request, true), true), acc(SOL_CUSTODY), acc(oracles.doves), acc(oracles.pythnet), acc(USDC_CUSTODY), mint, acc(PERPS), tp, atp, sys, ev, prog] });
}

// Custody account: the two price feeds a trigger order names.
// doves: the custody's aggregated Doves feed (dovesAgOracle, after jumpRateState); the program checks it (6002 otherwise).
export const custodyOracles = (data) => ({ pythnet: new PublicKey(data.subarray(106, 138)), doves: new PublicKey(data.subarray(384, 416)) });

// Position account (210 bytes). price: average entry; amounts in USD (6 decimals).
export function decodePosition(data) {
  if (!data || data.length < 210) return null;
  return { owner: new PublicKey(data.subarray(8, 40)), side: data[152], openTime: Number(data.readBigInt64LE(136)) * 1000, updateTime: Number(data.readBigInt64LE(144)) * 1000, price: data.readBigUInt64LE(153),
    sizeUsd: data.readBigUInt64LE(161), collateralUsd: data.readBigUInt64LE(169), realisedPnlUsd: data.readBigInt64LE(177), snapshot: data.readBigUInt64LE(185) + (data.readBigUInt64LE(193) << 64n) };
}

// Move the standing stop to a new price (the request made by stopShort). sizeUsd: the request's own size (0 for a
// whole-position stop).
export function updateStop({ owner, request, stopPrice, oracles, sizeUsd = 0n }) {
  const data = Buffer.concat([disc('updateDecreasePositionRequest2'), u64(sizeUsd), u64(stopPrice)]);
  return new TransactionInstruction({ programId: PERPS, data, keys: [
    acc(owner, false, true), acc(perpetualsPda()), acc(JLP_POOL), acc(shortPositionPda(owner)), acc(request, true), acc(SOL_CUSTODY), acc(oracles.doves), acc(oracles.pythnet)] });
}

// A custody's cumulative borrow rate (fundingRateState.cumulativeInterestRate, u128 at 262).
const u128 = (b, o) => b.readBigUInt64LE(o) + (b.readBigUInt64LE(o + 8) << 64n);
export const cumulativeRate = (custodyData) => u128(custodyData, 262);

// What closing the short now would pay back, in micro-USD: collateral + profit − borrow fee − 0.06% close fee.
// The borrow fee is (USDC custody's cumulative rate − the position's snapshot) × size / 1e9: checked against Jupiter's
// own position API on live shorts (to the cent). solPrice: micro-USD.
export const CLOSE_FEE_BPS = 6n;
export function shortValue(pos, { solPrice, usdcRate }) {
  if (!pos || pos.sizeUsd === 0n) return { size: 0n, value: 0n, pnl: 0n, borrow: 0n };
  const pnl = (pos.sizeUsd * (pos.price - solPrice)) / pos.price;
  const borrow = usdcRate > pos.snapshot ? ((usdcRate - pos.snapshot) * pos.sizeUsd) / 1_000_000_000n : 0n;
  const close = (pos.sizeUsd * CLOSE_FEE_BPS) / 10_000n;
  const value = pos.collateralUsd + pnl - borrow - close;
  return { size: pos.sizeUsd, value: value > 0n ? value : 0n, pnl, borrow };
}

// Request accounts (PositionRequest) still open on a position: pending market requests and standing stops.
const REQUEST_DISC = createHash('sha256').update('account:PositionRequest').digest().subarray(0, 8);
export async function openRequests(conn, position) {
  const list = await conn.getProgramAccounts(PERPS, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(REQUEST_DISC) } }, { memcmp: { offset: 104, bytes: position.toBase58() } }] });
  return list.map(({ pubkey, account }) => ({ pubkey, ...decodeRequest(account.data) }));
}
// PositionRequest: owner 8, pool 40, custody 72, position 104, mint 136, openTime 168, updateTime 176, sizeUsdDelta 184,
// collateralDelta 192, requestChange 200, requestType 201, side 202, then options (priceSlippage, jupiterMinimumOut,
// preSwapAmount, triggerPrice, triggerAboveThreshold, entirePosition), executed, counter, bump, referral.
export function decodeRequest(d) {
  let o = 203;
  const opt = (n, read) => { if (d[o++] === 0) return null; const v = read(o); o += n; return v; };
  opt(8, (x) => d.readBigUInt64LE(x)); opt(8, (x) => d.readBigUInt64LE(x)); opt(8, (x) => d.readBigUInt64LE(x));
  const triggerPrice = opt(8, (x) => d.readBigUInt64LE(x)), above = opt(1, (x) => d[x] === 1), entire = opt(1, (x) => d[x] === 1);
  // stop: a trigger that closes a short when the price rises to it (a take-profit triggers below).
  return { change: d[200], type: d[201], sizeUsdDelta: d.readBigUInt64LE(184), collateralDelta: d.readBigUInt64LE(192), triggerPrice, above: !!above, entire: !!entire, executed: d[o] === 1, stop: d[200] === DECREASE && d[201] === TRIGGER && !!above };
}

export const STOP = TRIGGER, INCREASE_CHANGE = INCREASE, DECREASE_CHANGE = DECREASE;
