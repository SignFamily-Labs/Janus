// Pure helpers for building a Montra launch. No network, no wallet: easy to test.
export const HOLDERS = '0x0000000000000000000000000000000000000001';
export const ZERO = '0x0000000000000000000000000000000000000000';
export const ZERO_HASH = '0x' + '00'.repeat(32);
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const CODE = /^[a-z0-9][a-z0-9-]{2,31}$/;
const MARKER = '80218021802180218021802180218021';

export const DEFAULT_SPLIT = { janus: 1000, creator: 6000, holders: 3000 }; // shares of 10,000 (approved 2026-12-09)

export function isAddress(a) { return typeof a === 'string' && ADDR.test(a); }

// The creator's fee stream: Janus slot + creator + holders. Montra builds a FeeSplitter clone for 2 to 4 slots.
export function buildSplit({ treasury, creator, split = DEFAULT_SPLIT }) {
  if (!isAddress(treasury)) throw new Error('Janus treasury address is not set');
  if (!isAddress(creator)) throw new Error('Connect a wallet first');
  if (treasury.toLowerCase() === creator.toLowerCase()) throw new Error('Creator wallet cannot be the Janus treasury');
  const slots = [[treasury, split.janus], [creator, split.creator], [HOLDERS, split.holders]].filter(([, s]) => s > 0);
  const sum = slots.reduce((n, [, s]) => n + s, 0);
  if (sum !== 10000) throw new Error(`Split must add up to 10,000, got ${sum}`);
  if (slots.length < 2) throw new Error('A split needs at least two slots');
  if (split.janus < DEFAULT_SPLIT.janus) throw new Error('Janus slot below the disclosed default');
  return { feeRecipients: slots.map(([a]) => a), feeShares: slots.map(([, s]) => s) };
}

// Find the factory menu row for a quote asset, a fee tier and an anti-snipe window (seconds; 0 for none).
export function pickRow(configs, { quote, feePips, antiSnipeSeconds = 0 }) {
  const q = quote.toLowerCase();
  const hit = configs.find((c) => c.enabled && c.quote.toLowerCase() === q && Number(c.totalFeePips) === feePips && Number(c.earlyBuyFeeWindow) === antiSnipeSeconds);
  return hit ?? null;
}

export function tiersFor(configs, quote) {
  const q = quote.toLowerCase();
  const rows = configs.filter((c) => c.enabled && c.quote.toLowerCase() === q);
  return {
    fees: [...new Set(rows.map((c) => Number(c.totalFeePips)))].sort((a, b) => a - b),
    windows: [...new Set(rows.map((c) => Number(c.earlyBuyFeeWindow)))].sort((a, b) => a - b),
  };
}

// ERC-8021 builder-code suffix: code ASCII, its length byte, schema 00, 16-byte marker.
export function builderSuffix(code) {
  if (!CODE.test(code)) throw new Error('Invalid builder code');
  const hex = [...code].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  return '0x' + hex + code.length.toString(16).padStart(2, '0') + '00' + MARKER;
}

export function randomSalt() {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return '0x' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function cleanSymbol(s) { return String(s).trim().replace(/^\$/, ''); }

export function buildParams({ name, symbol, metadataURI, logo, description, socials = {}, configId, split, firstBuyAmount = 0n, firstBuyMinOut = 0n, salt = randomSalt() }) {
  const nm = String(name).trim();
  const sy = cleanSymbol(symbol);
  if (!nm || nm.length > 64) throw new Error('Name must be 1 to 64 characters');
  if (!sy || sy.length > 16) throw new Error('Symbol must be 1 to 16 characters');
  if (!metadataURI || !logo) throw new Error('Upload an image first');
  return {
    name: nm,
    symbol: sy,
    metadataURI,
    profile: { logo, description: String(description ?? '').slice(0, 500), socials: { telegram: '', twitter: '', discord: '', website: '', extra: '', ...socials } },
    configId: BigInt(configId),
    supply: 0n,
    salt,
    feeRecipients: split.feeRecipients,
    feeShares: split.feeShares,
    firstBuyAmount,
    firstBuyMinOut,
    permit: { deadline: 0n, v: 0, r: ZERO_HASH, s: ZERO_HASH },
  };
}

// Native-quoted rows: value is the launch fee plus the first buy. ERC-20 rows: the fee alone (the first buy is pulled, after an approval).
export function valueFor(row, launchFee, firstBuyAmount) {
  return row.quote.toLowerCase() === ZERO ? BigInt(launchFee) + BigInt(firstBuyAmount) : BigInt(launchFee);
}
