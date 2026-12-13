// Pure helpers for Janus on Solana. No network, no wallet: easy to test.
// Coins launch on Pump.fun's bonding-curve program. Janus takes its share through the coin's creator-fee
// sharing config, set in the launch and locked for good.

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isPubkey = (s) => typeof s === 'string' && B58.test(s);

export const SIDES = ['bull', 'bear'];
export const SIDE_LABEL = { bull: 'Bull', bear: 'Bear' };

// Split of each coin's creator fee, in shares of 10,000 (approved 2026-12-09, kept for Pump.fun 2026-12-12).
export const DEFAULT_SPLIT = { janus: 1000, creator: 6000, holders: 3000 };

// The on-chain shareholder list. Janus goes FIRST, so its address sits at a fixed byte offset in every
// sharing config and the board can find all Janus coins with one filtered scan.
// Holder rewards: the creator may give holders this part of their 60% (percent of the creator share). The holders'
// part goes to the public holders wallet; the bot pays each coin's holders from it.
export const HOLDER_PCTS = [0, 10, 20, 30];
export const holderBpsOf = (pct) => (DEFAULT_SPLIT.creator * pct) / 100;

// The locked split for a new coin: Janus 10%, then 30% to the burn wallet (or, for a Side Treasury coin, the treasury
// wallet), then the creator, then (with holder rewards) the holders wallet.
export function janusShares({ janus, burn, creator, holders = null, holderPct = 0, treasury = null }) {
  if (!HOLDER_PCTS.includes(holderPct)) throw new Error('Holder share must be one of ' + HOLDER_PCTS.join(', ') + '%');
  if (holderPct && !holders) throw new Error('Holder rewards are not set up yet');
  const second = treasury ?? burn, wallets = [janus, second, creator, ...(holderPct ? [holders] : [])];
  if (!wallets.every(isPubkey)) throw new Error('Fee wallets must be Solana addresses');
  if (new Set(wallets).size !== wallets.length) throw new Error('Creator wallet cannot be a Janus fee wallet');
  const hb = holderBpsOf(holderPct);
  return [
    { address: janus, shareBps: DEFAULT_SPLIT.janus },
    { address: second, shareBps: DEFAULT_SPLIT.holders },
    { address: creator, shareBps: DEFAULT_SPLIT.creator - hb },
    ...(hb ? [{ address: holders, shareBps: hb }] : []),
  ];
}

// Sharing-config layout (pump-fees program): 8 discriminator, bump, version, status, mint(32) at 11,
// admin(32) at 43, adminRevoked at 75, vec length (u32) at 76, then shareholders (32-byte address + u16 bps).
export const SHARE_OFFSET = 80;

// A coin counts as a Janus coin only if its split is locked and is one Janus writes: Janus 10%, then 30% to the burn
// wallet (or the Side Treasury wallet), then the creator, and, with holder rewards, the holders wallet with one of the
// allowed parts of the creator's 60%. Returns { creator, creatorBps, holderBps, treasury }, or null.
export function janusSplit(cfg, { janus, burn, holders = null, sideTreasury = null }) {
  const sh = cfg?.shareholders ?? [];
  const addr = (x) => (typeof x.address === 'string' ? x.address : x.address?.toBase58?.());
  if (!cfg?.adminRevoked || (sh.length !== 3 && sh.length !== 4)) return null;
  const [a, b, c, d] = sh;
  if (addr(a) !== janus || a.shareBps !== DEFAULT_SPLIT.janus) return null;
  const treasury = !!sideTreasury && addr(b) === sideTreasury;
  if ((addr(b) !== burn && !treasury) || b.shareBps !== DEFAULT_SPLIT.holders) return null;
  let holderBps = 0;
  if (d) {
    if (!holders || addr(d) !== holders || !HOLDER_PCTS.slice(1).map(holderBpsOf).includes(d.shareBps)) return null;
    holderBps = d.shareBps;
  }
  if (c.shareBps !== DEFAULT_SPLIT.creator - holderBps) return null;
  return { creator: addr(c), creatorBps: c.shareBps, holderBps, treasury };
}
// The creator's address of a Janus coin, or null.
export const janusCreator = (cfg, wallets) => janusSplit(cfg, wallets)?.creator ?? null;

// Curve math from a decoded bonding curve and the program's global settings (all integer strings or BN).
// Coins have 6 decimals. Amounts come out in the coin's pair: SOL (9 decimals) unless decimals says otherwise
// (8 for a stock pair).
export function curveStats(curve, global, decimals = 9) {
  const n = (x) => Number(String(x ?? 0)), q = 10 ** decimals;
  const vSol = n(curve.virtualQuoteReserves ?? curve.virtualSolReserves), vTok = n(curve.virtualTokenReserves);
  const price = vTok ? (vSol / q) / (vTok / 1e6) : 0; // pair units per whole token
  const supply = n(curve.tokenTotalSupply) / 1e6;
  // A curve's own starting reserve when it records one (every token-paired curve does); else the program's SOL
  // default.
  const s0 = n(curve.initialVirtualQuoteReserves) || n(global.initialVirtualSolReserves);
  const t0 = n(global.initialVirtualTokenReserves), r0 = n(global.initialRealTokenReserves);
  const goal = t0 > r0 ? ((s0 * t0) / (t0 - r0) - s0) / q : 0; // what it takes to buy every curve token
  const left = n(curve.realTokenReserves);
  const progress = curve.complete ? 1 : r0 ? Math.max(0, Math.min(1, 1 - left / r0)) : 0;
  return { price, supply, mcap: price * supply, raised: n(curve.realQuoteReserves ?? curve.realSolReserves) / q, goal, progress, graduated: !!curve.complete };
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

// SOL kept back when someone presses Max on a buy: network fees plus rent for a new token account.
export const SOL_RESERVE = 10_000_000n; // 0.01 SOL

// Plain-language reason for a failed Solana trade or launch.
export function solRefusal(err) {
  const m = String(err?.message ?? err ?? '') + ' ' + String(err?.logs?.join?.(' ') ?? '');
  if (err?.code === 4001 || /reject|denied|cancel/i.test(m)) return 'You cancelled in your wallet. Nothing was sent.';
  if (/insufficient lamports|insufficient funds|no record of a prior credit|0x1\b/i.test(m)) return 'Not enough SOL to cover this and the network fee.';
  if (/slippage|TooMuchSolRequired|TooLittleSolReceived|ExceededSlippage|0x1772\b|0x1773\b/i.test(m)) return 'The price moved past your slippage limit. Nothing was traded. Try again or raise slippage.';
  if (/blockhash|expired|block height exceeded/i.test(m)) return 'The trade took too long and expired. Nothing was traded. Try again.';
  if (/BondingCurveComplete|0x1775\b|migrat/i.test(m)) return 'This coin has graduated. Its bonding curve is closed.';
  return 'The trade did not go through. Nothing was traded. Try again.';
}
