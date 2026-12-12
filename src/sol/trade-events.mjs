// The trade records the curve and pool programs log on every trade (inner instructions: an 8-byte tag, then the
// event). sol is what the trader paid (buy) or got (sell), trading fees included. Shared by the coin page and the
// scoreboard on the server.
import bs58 from 'bs58';
import { PUMP_PROGRAM_ID, PUMP_AMM_PROGRAM_ID, PUMP_SDK } from '@pump-fun/pump-sdk';

const CURVE = PUMP_PROGRAM_ID.toBase58(), AMM = PUMP_AMM_PROGRAM_ID.toBase58();

// Returns a function for parseTrade's events option. mint, poolPk: base58; poolPk only after graduation.
export function tradeEventsFor({ mint, poolPk = null }) {
  return (tx) => {
    const out = [];
    for (const g of tx.meta?.innerInstructions ?? []) for (const ix of g.instructions) {
      if (!ix.data) continue;
      const pid = ix.programId?.toBase58?.() ?? String(ix.programId);
      if (pid !== CURVE && pid !== AMM) continue;
      const d = Buffer.from(bs58.decode(ix.data)).subarray(16);
      try {
        if (pid === CURVE) {
          const e = PUMP_SDK.decodeTradeEventBc(d);
          const sol = BigInt(e.solAmount.toString()), fees = BigInt(e.fee.toString()) + BigInt(e.creatorFee.toString());
          out.push({ mint: e.mint.toBase58(), user: e.user.toBase58(), sol: e.isBuy ? sol + fees : sol - fees });
        } else if (poolPk) {
          const buy = /Instruction: Buy/.test((tx.meta.logMessages ?? []).join(' '));
          const e = buy ? PUMP_SDK.decodeBuyEventAmm(d) : PUMP_SDK.decodeSellEventAmm(d);
          if (e.pool?.toBase58() === poolPk) out.push({ mint, user: e.user.toBase58(), sol: BigInt((buy ? e.userQuoteAmountIn : e.userQuoteAmountOut).toString()) });
        }
      } catch { /* another kind of event */ }
    }
    return out;
  };
}
