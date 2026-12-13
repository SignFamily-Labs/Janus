# Janus

**Pick a side.** Janus is a launchpad on **Solana** where every coin joins the Bulls or the Bears. Coins launch on Pump.fun's open bonding-curve program (`@pump-fun/pump-sdk`): no custom programs, no custody.

- **Bulls** and **Bears** both trade against SOL. Every coin has 1B supply (6 decimals).
- **Bears** are a team and a rivalry. A Bear coin is a game, not a short, a hedge or an inverse position.
- The side is written into the coin's metadata (an attribute and a `Side: Bull|Bear · launched on Janus` line), so Janus indexes it from chain.
- Each coin's **creator fee** is split by a pump-fees sharing config written in the launch and locked (`adminRevoked`): **Janus 10% · buyback-and-burn 30% · creator 60%**. Janus is listed first, so the board finds every Janus coin with one `getProgramAccounts` filter at byte 80 (`janus`/`burn` wallets in `site/sol.json`). Anyone can pay out a coin's waiting fees.
- When the curve fills (about 85 SOL), liquidity moves to a pool and is locked; the creator fee keeps flowing with the same split.

> Status: **live on Solana mainnet** (`site/sol.json` = `site/sol.mainnet.json`). The daily bot (`/api/sol/burn-run`, hourly cron) pays out fees, buys back and burns, runs the weekly pot, holder rewards and Side Treasuries (Bull: holds the stock; Bear: a 1x SOL short on Jupiter Perps, `src/sol/jup-perps.mjs`, built from the program's on-chain IDL), and leaves a `janus:run` receipt. `/check?mint=…` checks one coin; the launch page's Test run simulates a launch without sending. Nothing here is financial advice.

**$JANUS** launches on Pump.fun directly, not through Janus, so it has no Janus split. Right after launch the team wallet locks its whole creator fee to the rewards wallet on `/janus-setup` (`src/sol/janus-token.mjs`); the bot then splits it daily 40 / 35 / 25 (buyback and burn / pot / treasury). The bot and the books pick it up once `janusMint` and `team` are set in the settings.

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
