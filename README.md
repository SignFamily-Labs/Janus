# Janus

**Pick a side.** Janus is a launchpad on **Solana** where every coin joins the Bulls or the Bears. Coins launch on Meteora's Dynamic Bonding Curve through Janus's own config keys: no custom programs, no custody.

- **Bulls** fit pairs with real stocks. Meteora accepts all 392 xStocks as pairs (each has a DBC token badge, list in `src/sol/xstocks.json`); Janus opens with the most traded, one config per pair.
- **Bears** are a team and a rivalry. A Bear coin is a game, not a short, a hedge or an inverse position.
- The side is written into the coin's metadata (an attribute and a `Side: Bull|Bear · launched on Janus` line), so Janus indexes it from chain.
- Trading fees, after Meteora's 20% cut, split on chain **creator 60% · Janus 40%**. Janus spends 30 of its 40 points buying back and burning that coin.
- When the curve fills, liquidity graduates to a Meteora DAMM v2 pool and is locked for good.

> Status: **Solana devnet preview** (`site/sol.json`). Mainnet needs the SOL, USDC and stock config keys, a dedicated RPC, and the fee and graduation levels. Nothing here is financial advice.

## Pages

| Page | What it does |
|---|---|
| `index.html` | Founders, Bulls vs Bears balance, both columns, closest to graduation, search |
| `explore.html` | Every Janus coin by side, sortable |
| `launch.html` | Launch flow: side, coin, pair, fee split, wallet signs |
| `coin.html?pool=…` | Price, progress, holders, buy and sell on the curve |
| `me.html` | A wallet's launches, holdings, and creator fee claims |
| `rules.html` | Sides, fee calculator, graduation, risks |

Page scripts live in `src/sol/*-app.mjs` and are bundled into `site/app/` (`npm run build`). Uploads go to Vercel Blob (`api/sol/upload.js`); locally `scripts/dev.mjs` stores them in `site/dev-uploads/`. The home page's Solana market data (SOL price, DEX and launchpad volume, Jupiter trending, DexScreener boosts, new launches, xStocks) comes from `api/sol/market.js`, cached for 90 s at the edge; all sources are public and keyless.

## Chains

- **Solana**: live (devnet preview for now).
- **Elysium**: hidden. The site as it last ran on Elysium is tagged `elysium-final`. Its launch and trade sources (`src/launch-app.mjs`, `src/trade-app.mjs`, `src/claim-app.mjs`, `src/trade-lib.mjs`, `abi/`) stay in the repo and in the tests, but nothing of it is built or served.
- More chains (Robinhood chain next) plug in later behind a chain switch.

## Run it

```bash
npm install
npm run build   # page bundles into site/app/
npm run dev     # http://localhost:4177
npm test
```
