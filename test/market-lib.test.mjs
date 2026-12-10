import test from 'node:test';
import assert from 'node:assert/strict';
import { trendingFrom, freshFrom, stocksFrom, boostedFrom, launchpadsFrom, geckoTrending, buildMarket, XSTOCKS } from '../src/sol/market-lib.mjs';

const tok = (o) => ({ id: 'Mint' + o.symbol, name: o.symbol + ' coin', icon: 'https://x/i.png', mcap: 1000, holderCount: 10, tags: [], ...o });

test('trending drops stocks, stablecoins, slurs and coins with no image', () => {
  const out = trendingFrom([
    tok({ symbol: 'DOG' }), tok({ symbol: 'USDC' }), tok({ symbol: 'TSLA', tags: ['stocks', 'rwa'] }),
    tok({ symbol: 'NVDAx', name: 'NVIDIA xStock', id: 'XsNvda' }), tok({ symbol: 'NIGGA' }), tok({ symbol: 'NOPIC', icon: null }),
  ]);
  assert.deepEqual(out.map((t) => t.symbol), ['DOG']);
});

test('fresh launches need an image and a few holders; launchpad "blank" reads as none', () => {
  const out = freshFrom([tok({ symbol: 'A', holderCount: 2 }), tok({ symbol: 'B', launchpad: 'blank' }), tok({ symbol: 'C', launchpad: 'pump.fun' })]);
  assert.deepEqual(out.map((t) => [t.symbol, t.launchpad]), [['B', null], ['C', 'pump.fun']]);
});

test('stocks keep only xStocks, most traded first', () => {
  const s = (sym, v) => tok({ symbol: sym, id: 'Xs' + sym, name: sym + ' xStock', stats24h: { buyVolume: v, sellVolume: v } });
  const out = stocksFrom([s('AAx', 1), s('BBx', 5), tok({ symbol: 'MEME' })]);
  assert.deepEqual(out.map((t) => [t.symbol, t.name, t.vol24h]), [['BBx', 'BBx', 10], ['AAx', 'AAx', 2]]);
});

test('boosted coins take their deepest pair, skip other chains and unpriced tokens', () => {
  const boosts = [{ chainId: 'solana', tokenAddress: 'A', totalAmount: 100 }, { chainId: 'base', tokenAddress: 'B' }, { chainId: 'solana', tokenAddress: 'C' }];
  const pairs = [
    { baseToken: { address: 'A', symbol: 'AAA', name: 'A' }, liquidity: { usd: 10 }, priceUsd: '1', dexId: 'raydium' },
    { baseToken: { address: 'A', symbol: 'AAA', name: 'A' }, liquidity: { usd: 99 }, priceUsd: '2', dexId: 'pumpswap', url: 'https://dexscreener.com/solana/p', info: { imageUrl: 'http://not-https' } },
  ];
  const [a, ...rest] = boostedFrom(boosts, pairs);
  assert.equal(rest.length, 0);
  assert.equal(a.price, 2); assert.equal(a.dex, 'pumpswap'); assert.equal(a.icon, null); assert.equal(a.boosts, 100);
});

test('launchpads: only the Launchpad category, biggest first, short names', () => {
  const out = launchpadsFrom({ protocols: [
    { name: 'Orca', category: 'Dexs', total24h: 9e9 }, { name: 'Meteora Dynamic Bonding Curve', category: 'Launchpad', total24h: 5 },
    { name: 'pump.fun', category: 'Launchpad', total24h: 80, logo: 'https://l/p.png' }, { name: 'Dead', category: 'Launchpad', total24h: 0 },
  ] });
  assert.deepEqual(out.map((p) => p.name), ['pump.fun', 'Meteora DBC']);
});

test('GeckoTerminal fallback reads tokens from the included list', () => {
  const out = geckoTrending({ data: [{ attributes: { base_token_price_usd: '0.5', market_cap_usd: '100', volume_usd: { h24: '7' }, price_change_percentage: { h1: '1', h24: '-2' } }, relationships: { base_token: { data: { id: 't1' } } } }],
    included: [{ type: 'token', id: 't1', attributes: { address: 'M1', symbol: 'GEK', name: 'Gecko', image_url: 'https://g/i.png' } }] });
  assert.deepEqual([out[0].symbol, out[0].price, out[0].change24h], ['GEK', 0.5, -2]);
});

test('one failed source leaves its section empty and the feed still builds', async () => {
  const m = await buildMarket(async (url) => { if (url.includes('dexscreener')) throw new Error('down'); if (url.includes('price/v3')) return { So11111111111111111111111111111111111111112: { usdPrice: 150, priceChange24h: 2 } }; return []; });
  assert.equal(m.sol.price, 150); assert.deepEqual(m.boosted, []); assert.equal(m.stockCount, XSTOCKS.length);
  assert.ok(XSTOCKS.length > 300 && XSTOCKS.every((s) => s.mint.startsWith('Xs')));
});
