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
console.log('built site/launch.bundle.js and site/trade.bundle.js');
