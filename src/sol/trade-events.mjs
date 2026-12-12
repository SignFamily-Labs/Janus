// The trade records the curve and pool programs log on every trade (inner instructions: an 8-byte tag, then the
// event). sol is what the trader paid (buy) or got (sell), trading fees included, in the smallest unit of the coin's
// pair (lamports for SOL); price is pair units per whole token right after the trade, from the reserves the record
// carries (coins have 6 decimals, SOL 9, stock pairs 8). Shared by the coin page and the scoreboard on the server.
import bs58 from 'bs58';
import { PUMP_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, PUMP_SDK } from './pump.mjs';

const CURVE = PUMP_PROGRAM_ID.toBase58(), AMM = PUMP_AMM_PROGRAM_ID.toBase58();
const n = (x) => Number(String(x ?? 0));
const WSOL = 'So11111111111111111111111111111111111111112', ZERO = '11111111111111111111111111111111';
// Each record starts with its type's 8-byte tag (Anchor: sha256('event:<Name>')). Reading the tag, not the logs, tells
// a pool buy from a sell even when the trade went through the swap router.
const TAG = { trade: 'bddb7fd34ee661ee', buy: '67f4521f2cf57777', sell: '3e2f370aa503dc2a' };
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

// Returns a function for parseTrade's events option. mint, poolPk: base58; poolPk only after graduation.
// quoteMint, decimals: the coin's pair (SOL by default).
export function tradeEventsFor({ mint, poolPk = null, quoteMint = WSOL, decimals = 9 }) {
  const priceOf = (q, raw) => { const s = n(q), t = n(raw); return t > 0 ? (s / 10 ** decimals) / (t / 1e6) : null; };
  return (tx) => {
    const out = [];
    for (const g of tx.meta?.innerInstructions ?? []) for (const ix of g.instructions) {
      if (!ix.data) continue;
      const pid = ix.programId?.toBase58?.() ?? String(ix.programId);
      if (pid !== CURVE && pid !== AMM) continue;
      const raw = Buffer.from(bs58.decode(ix.data)), tag = hex(raw.subarray(8, 16)), d = raw.subarray(16);
      try {
        if (pid === CURVE) {
          if (tag !== TAG.trade) continue;
          const e = PUMP_SDK.decodeTradeEventBc(d);
          // A token-paired trade reports its amounts and reserves in the quote fields.
          const qm = e.quoteMint?.toBase58?.() ?? ZERO, token = qm !== ZERO && qm !== WSOL && n(e.quoteAmount) > 0;
          const sol = BigInt((token ? e.quoteAmount : e.solAmount).toString()), fees = BigInt(e.fee.toString()) + BigInt(e.creatorFee.toString());
          out.push({ mint: e.mint.toBase58(), user: e.user.toBase58(), sol: e.isBuy ? sol + fees : sol - fees, price: priceOf(token ? e.virtualQuoteReserves : e.virtualSolReserves, e.virtualTokenReserves) });
        } else if (poolPk) {
          if (tag !== TAG.buy && tag !== TAG.sell) continue;
          const buy = tag === TAG.buy;
          const e = buy ? PUMP_SDK.decodeBuyEventAmm(d) : PUMP_SDK.decodeSellEventAmm(d);
          if (e.pool?.toBase58() !== poolPk) continue;
          // The pool's own balances after the trade give the exact price (the record's amounts leave out how fees
          // settle); the record's reserves are the fallback.
          const held = (m) => (tx.meta.postTokenBalances ?? []).find((x) => x.owner === poolPk && x.mint === m)?.uiTokenAmount.amount;
          const qPost = held(quoteMint), bPost = held(mint);
          const q = n(e.poolQuoteTokenReserves), b = n(e.poolBaseTokenReserves);
          const price = qPost != null && bPost != null ? priceOf(qPost, bPost)
            : buy ? priceOf(q + n(e.quoteAmountInWithLpFee), b - n(e.baseAmountOut)) : priceOf(q - n(e.quoteAmountOut), b + n(e.baseAmountIn));
          out.push({ mint, user: e.user.toBase58(), sol: BigInt((buy ? e.userQuoteAmountIn : e.userQuoteAmountOut).toString()), price });
        }
      } catch { /* another kind of event */ }
    }
    return out;
  };
}
