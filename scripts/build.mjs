// Bundles the launch page and the trade panel (viem + our helpers). Everything else is plain static files.
import { build } from 'esbuild';
await build({
  entryPoints: ['src/launch-app.mjs'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  outfile: 'site/launch.bundle.js',
  legalComments: 'none',
});
// The coin page's buy/sell panel (viem + the router), loaded on demand by site/js/coin.js.
await build({
  entryPoints: ['src/trade-app.mjs'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  outfile: 'site/trade.bundle.js',
  legalComments: 'none',
});
// Solana preview (Meteora DBC + web3.js). Needs Node's Buffer in the browser.
await build({
  entryPoints: ['src/sol/launch-app.mjs'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  platform: 'browser',
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
  outfile: 'site/sol.bundle.js',
  legalComments: 'none',
});
await build({
  entryPoints: ['src/sol/coin-app.mjs'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  platform: 'browser',
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
  outfile: 'site/sol-coin.bundle.js',
  legalComments: 'none',
});
console.log('built site/launch.bundle.js, site/trade.bundle.js, site/sol.bundle.js and site/sol-coin.bundle.js');
