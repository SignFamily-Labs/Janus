# Janus

**Pick a side.** Janus is a launchpad on [Elysium](https://montramarkets.xyz) where every coin joins the Bulls or the Bears. It is a front-end built on top of Montra's launch factory: no custom contracts, no custody.

- **Bulls** pair with HYPE, tokenized stocks or 3x long tokens.
- **Bears** are a team and a rivalry. A Bear coin is a game, not a short, a hedge or an inverse position.
- One transaction creates the coin, its Uniswap v4 pool and its locked liquidity. The supply has no owner, no mint and no tax.
- The creator side of every fee is split **Janus 10% · creator 60% · holders 30%**, written into the pool at launch and shown before you sign.

> Status: early. The site runs, the launch flow is verified on Elysium, and the $JANUS token is not launched. Nothing here is financial advice.

## What is in the box

| Page | What it does |
|---|---|
| `index.html` | The face-off, live balance between sides, latest coins |
| `explore.html` | Janus coins split by side, plus the stock and 3x markets already on Montra |
| `coin.html` | Price chart, trades, holders, fee split for one coin |
| `launch.html` | Stepped launch flow with a live preview |
| `me.html` | A wallet's launches and holdings (read only) |
| `rules.html` | What a side means, a fee calculator, the risks |

## How it works

- **Reads:** Montra's public API (`api.montramarkets.xyz`) and the Elysium RPC. Janus coins are the ones launched with our ERC-8021 builder code; their side is read from a `Side: Bull|Bear` line the launch page writes into the coin's description.
- **Writes:** the launch page calls Montra's `LaunchFactory.launch` from the user's wallet with a three-way fee split, using [viem](https://viem.sh). Janus never holds funds.
- **Uploads:** Montra's image and metadata endpoints allow no cross-origin POST, so they go through a same-origin proxy (`scripts/dev.mjs` locally, a rewrite in `netlify.toml` when deployed).

## Run it

```bash
npm install
npm run build   # bundles the launch page (viem) into site/launch.bundle.js
npm run dev     # http://localhost:4177
npm test        # launch-parameter tests against Montra's real ABI
```

Config lives in `site/site.json`: `treasury` (receives the Janus fee slot), `builderCode`, the chain id and endpoints. With `treasury` unset, launching is disabled.

## Layout

```
site/        static pages, styles.css, js/ (common, data, page scripts)
src/         launch-lib.mjs (pure helpers), launch-app.mjs (wallet and launch flow)
abi/         Montra LaunchFactory ABI
scripts/     dev server with the upload proxy, bundler
test/        node:test suite
```

## Design

A Roman coin with two faces, split down the middle. Near-black, bone type, a serif display face and a gold seam. Bull is teal `#26b5a2`, Bear is vermilion `#f0603a`; the pair is checked for colour-blind safety and every side mark also carries an arrow and a label.

## Risks

Prices are set only by trading and a coin can fall to almost nothing. Stock tokens follow US market hours, have thin pools here and can be paused by their issuers. 3x long tokens decay in choppy markets. Holder rewards depend on trading fees and are not a promise of yield. Janus is not affiliated with Montra.
