// Pure helpers for Janus on Solana. No network, no wallet: easy to test.
// Launches run on Meteora's Dynamic Bonding Curve (DBC); Janus owns one config key per pair.

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isPubkey = (s) => typeof s === 'string' && B58.test(s);

export const SIDES = ['bull', 'bear'];
export const SIDE_LABEL = { bull: 'Bull', bear: 'Bear' };

// Pairs a coin can launch against. Mainnet mints; the devnet list swaps stocks for test mints.
// xStocks are Backed's Token-2022 mints (8 decimals). Checked against two independent listings
// (Bitquery's xStocks docs and a Nolus listing PR), 2026-12-10. Match the whole address, never the "Xs" prefix.
export const QUOTES = {
  mainnet: [
    { key: 'SOL', name: 'SOL', group: 'crypto', mint: 'So11111111111111111111111111111111111111112', decimals: 9, token2022: false },
    { key: 'USDC', name: 'USDC', group: 'crypto', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, token2022: false },
    { key: 'TSLAx', name: 'Tesla', group: 'stock', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', decimals: 8, token2022: true },
    { key: 'NVDAx', name: 'NVIDIA', group: 'stock', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', decimals: 8, token2022: true },
    { key: 'SPYx', name: 'S&P 500', group: 'stock', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', decimals: 8, token2022: true },
  ],
  devnet: [
    { key: 'SOL', name: 'SOL', group: 'crypto', mint: 'So11111111111111111111111111111111111111112', decimals: 9, token2022: false },
  ],
};
export const quoteFor = (net, key) => QUOTES[net]?.find((q) => q.key === key) ?? null;

// Fee split of the creator-side trading fees, in shares of 10,000 (approved 2026-12-09, carried to Solana in note 32).
export const DEFAULT_SPLIT = { janus: 1000, creator: 6000, holders: 3000 };

// DBC pays fees to two parties: the partner (Janus) and the creator. Janus's partner slot carries its own 10%
// plus the 30% holder share, which Janus routes to buyback-and-burn of that coin (Classic and Stock coins).
// So the on-chain creator share is 60%, partner 40%.
export function dbcFeeShares(split = DEFAULT_SPLIT) {
  const sum = split.janus + split.creator + split.holders;
  if (sum !== 10000) throw new Error(`Split must add up to 10,000, got ${sum}`);
  if (split.janus < DEFAULT_SPLIT.janus) throw new Error('Janus slot below the disclosed default');
  return { creatorPct: split.creator / 100, partnerPct: (split.janus + split.holders) / 100 };
}

// The side is written into the token's metadata JSON (an attribute, plus a plain line in the description),
// so any explorer shows it and Janus can index it without a database.
export const SIDE_LINE = (side) => `Side: ${SIDE_LABEL[side]} · launched on Janus`;

export function cleanSymbol(s) { return String(s ?? '').trim().replace(/^\$/, '').toUpperCase(); }

export function buildMetadata({ name, symbol, description = '', image, side, socials = {} }) {
  const nm = String(name ?? '').trim();
  const sy = cleanSymbol(symbol);
  if (!SIDES.includes(side)) throw new Error('Pick a side');
  if (!nm || nm.length > 32) throw new Error('Name must be 1 to 32 characters');
  if (!/^[A-Z0-9]{1,10}$/.test(sy)) throw new Error('Symbol must be 1 to 10 letters or digits');
  if (!image) throw new Error('Add an image');
  const desc = String(description).trim().slice(0, 500);
  const links = Object.fromEntries(Object.entries(socials).filter(([, v]) => v));
  return {
    name: nm,
    symbol: sy,
    description: (desc ? desc + '\n\n' : '') + SIDE_LINE(side),
    image,
    ...links,
    attributes: [{ trait_type: 'side', value: SIDE_LABEL[side] }, { trait_type: 'launchpad', value: 'Janus' }],
  };
}

// Read a coin's side back from its metadata JSON (attribute first, description line as fallback).
export function parseSide(meta) {
  const a = meta?.attributes?.find?.((x) => x?.trait_type === 'side')?.value;
  const v = String(a ?? '').toLowerCase();
  if (SIDES.includes(v)) return v;
  const m = /Side:\s*(Bull|Bear)\s*·\s*launched on Janus/i.exec(meta?.description ?? '');
  return m ? m[1].toLowerCase() : null;
}

// Phone browsers have no wallet; open the current page inside the wallet app's own browser.
export function walletLinks(url) {
  const u = encodeURIComponent(url);
  const ref = encodeURIComponent(new URL(url).origin);
  return [
    { name: 'Phantom', href: `https://phantom.app/ul/browse/${u}?ref=${ref}`, color: '#ab9ff2' },
    { name: 'Solflare', href: `https://solflare.com/ul/v1/browse/${u}?ref=${ref}`, color: '#fc7227' },
    { name: 'Backpack', href: `https://backpack.app/ul/v1/browse/${u}?ref=${ref}`, color: '#e33e3f' },
  ];
}

// --- Trading helpers (coin page) ---

// Spot price in quote per whole token, from the pool's Q64.64 square-root price.
export function priceFromSqrt(sqrtPrice, baseDecimals, quoteDecimals) {
  const r = Number(BigInt(String(sqrtPrice))) / 2 ** 64;
  return r * r * 10 ** (baseDecimals - quoteDecimals);
}

// Who gets what from one trade's fee, from a Meteora quote (tradingFee = creator + partner, protocolFee = Meteora).
// creatorPct is the config's creatorTradingFeePercentage; Janus's partner slot holds its 10% and the 30% burn share.
export function tradeFees(quote, creatorPct) {
  const trading = BigInt(String(quote?.tradingFee ?? 0)), meteora = BigInt(String(quote?.protocolFee ?? 0));
  const creator = (trading * BigInt(creatorPct)) / 100n;
  return { total: trading + meteora, meteora, creator, janus: trading - creator };
}

// SOL kept back when someone presses Max on a buy: network fees plus rent for a new token account.
export const SOL_RESERVE = 10_000_000n; // 0.01 SOL

// Plain-language reason for a failed Solana trade or launch.
export function solRefusal(err) {
  const m = String(err?.message ?? err ?? '') + ' ' + String(err?.logs?.join?.(' ') ?? '');
  if (err?.code === 4001 || /reject|denied|cancel/i.test(m)) return 'You cancelled in your wallet. Nothing was sent.';
  if (/insufficient lamports|insufficient funds|no record of a prior credit|0x1\b/i.test(m)) return 'Not enough SOL to cover this and the network fee.';
  if (/slippage|ExceededSlippage|0x1772\b/i.test(m)) return 'The price moved past your slippage limit. Nothing was traded. Try again or raise slippage.';
  if (/blockhash|expired|block height exceeded/i.test(m)) return 'The trade took too long and expired. Nothing was traded. Try again.';
  if (/PoolIsCompleted|0x177d\b|migrat/i.test(m)) return 'This coin has graduated. Its bonding curve is closed.';
  return 'The trade did not go through. Nothing was traded. Try again.';
}
