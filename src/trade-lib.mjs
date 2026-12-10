// Pure helpers for trading a Montra pool through its LaunchRouter. No network, no wallet: easy to test.
export const ZERO = '0x0000000000000000000000000000000000000000';
export const DYNAMIC_FEE = 0x800000; // Montra pools are dynamic-fee v4 pools
const ADDR = /^0x[0-9a-fA-F]{40}$/;

// The v4 pool key, built from the API's token record. The quote asset sits on currency0 or currency1.
export function poolKey(coin) {
  const p = coin?.pool, quote = coin?.quote?.address, token = coin?.address;
  if (!p || !ADDR.test(quote ?? '') || !ADDR.test(token ?? '') || !ADDR.test(p.hook ?? '')) throw new Error('This coin has no tradable pool');
  const [currency0, currency1] = p.quoteIsCurrency0 ? [quote, token] : [token, quote];
  return { currency0, currency1, fee: DYNAMIC_FEE, tickSpacing: p.tickSpacing, hooks: p.hook };
}

// A buy spends the quote asset; a sale spends the coin. zeroForOne is true when the input is currency0.
export function direction(coin, side) {
  const q0 = !!coin.pool.quoteIsCurrency0;
  const buy = side === 'buy';
  return { zeroForOne: buy ? q0 : !q0, input: buy ? coin.quote.address : coin.address, output: buy ? coin.address : coin.quote.address, inDecimals: buy ? coin.quote.decimals : 18, outDecimals: buy ? 18 : coin.quote.decimals };
}

// The least we accept, in basis points of slippage under the quote.
export function minOut(amountOut, slippageBps) {
  const bps = BigInt(Math.max(0, Math.min(5000, Math.round(slippageBps))));
  return (BigInt(amountOut) * (10000n - bps)) / 10000n;
}

// Parse a typed amount into base units. Returns null for empty or invalid input.
export function parseAmount(text, decimals) {
  const v = String(text ?? '').trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(v) || v === '' || v === '.') return null;
  const [w, f = ''] = v.split('.');
  if (f.length > decimals) return null;
  const n = BigInt((w || '0') + f.padEnd(decimals, '0'));
  return n > 0n ? n : null;
}

// Base units back to a short readable number.
export function formatAmount(n, decimals, digits = 6) {
  const s = BigInt(n).toString().padStart(decimals + 1, '0');
  const w = s.slice(0, s.length - decimals), f = s.slice(s.length - decimals).replace(/0+$/, '');
  const wn = w.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!f) return wn;
  const keep = w !== '0' ? Math.max(0, Math.min(digits, 8 - w.length)) : digits;
  const ff = f.slice(0, keep).replace(/0+$/, '');
  return ff ? wn + '.' + ff : wn;
}

// Plain words for the refusals a quote or a trade can come back with (selectors from Montra's published ABIs).
const REFUSALS = {
  '0xa1b44d46': 'The pool can’t fill that right now: there isn’t enough on the other side yet. Try a smaller amount.', // PartialFillRejected
  '0x93dafdf1': 'That is more than the pool can deliver. Try a smaller amount.', // SafeCastOverflow
  '0x4e86d23a': 'The price moved past your slippage limit. Try again or allow more slippage.', // TooLittleReceived
  '0xf80dbaea': 'The quote expired before it landed. Try again.', // Expired
};
export function refusal(err) {
  const text = [err?.shortMessage, err?.details, err?.message, JSON.stringify(err?.cause?.data ?? '')].join(' ');
  if (/user rejected|denied|rejected the request/i.test(text)) return 'You cancelled it in your wallet.';
  if (/insufficient funds/i.test(text)) return 'Not enough HYPE in your wallet to pay for this and the gas.';
  for (const [sel, msg] of Object.entries(REFUSALS)) if (text.includes(sel.slice(2))) return msg;
  if (/TooLittleReceived/.test(text)) return REFUSALS['0x4e86d23a'];
  if (/Expired/.test(text)) return REFUSALS['0xf80dbaea'];
  return err?.shortMessage || err?.message || 'Something went wrong.';
}
