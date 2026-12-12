// Parsed transactions straight from the RPC, any version. web3.js 1.x refuses the newer version-1 transactions now
// on mainnet, and one of them in a batch fails the whole batch; this asks for them as JSON and returns them as the RPC
// sends them (account keys as { pubkey } objects with base58 strings; the readers accept either shape).
// One batched request for up to 20 signatures; a signature the RPC doesn't have comes back as null.
export async function parsedTxs(conn, sigs, fetchFn = (...a) => globalThis.fetch(...a)) {
  if (!sigs.length) return [];
  const body = sigs.map((s, id) => ({ jsonrpc: '2.0', id, method: 'getTransaction', params: [s, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }] }));
  const r = await fetchFn(conn.rpcEndpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${r.status} reading transactions`);
  const out = new Array(sigs.length).fill(null);
  for (const x of [].concat(await r.json())) if (x && Number.isInteger(x.id) && x.result) out[x.id] = x.result;
  return out;
}
