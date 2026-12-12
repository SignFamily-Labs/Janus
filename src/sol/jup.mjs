// SOL in and out of a stock pair. A stock-paired coin trades against the stock itself; to let people pay with SOL
// (or take SOL back), the coin page puts a swap between SOL and the stock in the same transaction as the trade, so
// it is one approval and lands whole or not at all. Swaps come from Jupiter's public, keyless API.
import { PublicKey, TransactionInstruction } from '@solana/web3.js';

const API = 'https://lite-api.jup.ag/swap/v1';
// Keeps the swap's account list short, so swap plus trade fit one transaction.
const MAX_ACCOUNTS = 22;

// A quote to swap exactly `amount` (smallest unit) of inputMint. Returns Jupiter's quote; outAmount is the expected
// result and otherAmountThreshold the least it can return within slippageBps.
export async function swapQuote({ inputMint, outputMint, amount, slippageBps, fetchFn = (...a) => globalThis.fetch(...a) }) {
  const u = `${API}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}&maxAccounts=${MAX_ACCOUNTS}&restrictIntermediateTokens=true`;
  const r = await fetchFn(u);
  const q = await r.json().catch(() => null);
  if (!r.ok || !q?.outAmount) throw new Error(q?.error ?? 'No swap route between SOL and this stock right now.');
  return q;
}

// The swap's instructions for `user`, without Jupiter's compute-budget instructions (the trade sets its own), and
// the lookup tables they need. wrapAndUnwrapSol: SOL goes in and out as plain SOL.
export async function swapInstructions(quote, user, fetchFn = (...a) => globalThis.fetch(...a)) {
  const r = await fetchFn(`${API}/swap-instructions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: user.toBase58?.() ?? String(user), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.swapInstruction) throw new Error(d?.error ?? 'The swap could not be built. Try again.');
  const ix = (x) => new TransactionInstruction({
    programId: new PublicKey(x.programId),
    keys: x.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(x.data, 'base64'),
  });
  return {
    setup: (d.setupInstructions ?? []).map(ix),
    swap: ix(d.swapInstruction),
    cleanup: d.cleanupInstruction ? [ix(d.cleanupInstruction)] : [],
    tables: d.addressLookupTableAddresses ?? [],
  };
}

// Lookup tables by address, read once per page.
const tables = new Map();
export function lookupTables(conn, addresses) {
  return Promise.all(addresses.map((a) => {
    if (!tables.has(a)) tables.set(a, conn.getAddressLookupTable(new PublicKey(a)).then((r) => r.value).catch((e) => { tables.delete(a); throw e; }));
    return tables.get(a);
  })).then((list) => list.filter(Boolean));
}
