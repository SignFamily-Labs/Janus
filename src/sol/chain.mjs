// Reads Janus coins from Solana: Metaplex metadata, the metadata JSON (image, side), pool state.
// Shared by the launch page list and the coin page.
import { PublicKey } from '@solana/web3.js';
import { parseSide } from './sol-lib.mjs';

export const METADATA_PROGRAM = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

export const metadataPda = (mint) =>
  PublicKey.findProgramAddressSync([new TextEncoder().encode('metadata'), METADATA_PROGRAM.toBytes(), mint.toBytes()], METADATA_PROGRAM)[0];

// Metaplex metadata: name, symbol, uri are borsh strings after key(1) + update authority(32) + mint(32).
export function readMetaplex(data) {
  let o = 65; const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const str = () => { const n = dv.getUint32(o, true); o += 4; const s = new TextDecoder().decode(data.subarray(o, o + n)); o += n; return s.replace(/\0+$/, ''); };
  return { name: str(), symbol: str(), uri: str() };
}

// Fetch a coin's metadata JSON. Only https links, or same-site links (the local dev store); anything else is skipped.
export async function fetchMeta(uri) {
  let u; try { u = new URL(uri); } catch { return null; }
  if (u.protocol !== 'https:' && u.origin !== location.origin) return null;
  try { const r = await fetch(u.href); return r.ok ? await r.json() : null; } catch { return null; }
}

// An image URL that is safe to show: https only (or same-site in dev).
export function safeImage(src) {
  try { const u = new URL(String(src ?? '')); return u.protocol === 'https:' || u.origin === location.origin ? u.href : null; } catch { return null; }
}

// Name, symbol, side, image and description for a list of mints, in one batch of account reads.
export async function coinInfos(conn, mints) {
  const infos = await conn.getMultipleAccountsInfo(mints.map(metadataPda));
  return Promise.all(mints.map(async (m, i) => {
    const base = infos[i] ? readMetaplex(infos[i].data) : { name: '?', symbol: '?', uri: '' };
    const meta = base.uri ? await fetchMeta(base.uri) : null;
    return { ...base, mint: m.toBase58(), side: parseSide(meta), image: safeImage(meta?.image), description: meta?.description ?? '', meta };
  }));
}
