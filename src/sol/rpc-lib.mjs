// Shared by the Vercel route (api/sol/rpc.js) and the dev server: forwards the site's Solana JSON-RPC calls to a
// private RPC (SOL_RPC_URL, e.g. a Helius URL with its key), so the key never reaches the browser. Without
// SOL_RPC_URL it falls back to the public endpoint for the network, so the site works the same.
// Only the methods the site uses pass, in small batches, so the key can't be borrowed for anything else.

export const PUBLIC_RPC = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com' };
export const MAX_RPC_BODY = 256 * 1024;
const MAX_BATCH = 20;

export const RPC_METHODS = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getProgramAccounts', 'getBalance',
  'getTokenAccountBalance', 'getTokenLargestAccounts', 'getTokenAccountsByOwner', 'getTokenSupply',
  'getSignaturesForAddress', 'getSignatureStatuses', 'getTransaction', 'getBlockTime',
  'getLatestBlockhash', 'isBlockhashValid', 'getBlockHeight', 'getSlot', 'getEpochInfo',
  'getMinimumBalanceForRentExemption', 'getFeeForMessage', 'getRecentPrioritizationFees',
  'getGenesisHash', 'getVersion', 'getHealth',
  'simulateTransaction', 'sendTransaction',
]);

// Returns { status, body } where body is a JSON string.
export async function forwardRpc(raw, { upstream, fetchImpl = fetch }) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return { status: 400, body: JSON.stringify({ error: 'Not JSON' }) }; }
  const calls = Array.isArray(msg) ? msg : [msg];
  if (!calls.length || calls.length > MAX_BATCH) return { status: 400, body: JSON.stringify({ error: 'Batch too large' }) };
  const bad = calls.find((c) => !c || typeof c.method !== 'string' || !RPC_METHODS.has(c.method));
  if (bad) return { status: 403, body: JSON.stringify({ jsonrpc: '2.0', id: bad?.id ?? null, error: { code: -32601, message: `Method not allowed: ${bad?.method}` } }) };
  const r = await fetchImpl(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
  return { status: r.status, body: await r.text() };
}

// Same-site only, like the upload route: other sites can't spend the key from a visitor's browser.
export function originAllowed(origin, host) {
  if (!origin) return true; // not a browser cross-site call; the method list still applies
  try { return new URL(origin).host === host; } catch { return false; }
}

export const upstreamFor = (env, net) => env.SOL_RPC_URL || PUBLIC_RPC[net] || PUBLIC_RPC.devnet;
