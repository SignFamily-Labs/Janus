// Bundles one script per page into site/app/. Shared code (web3.js, the Pump.fun SDK) is split into
// common chunks, so it downloads once and is cached across pages.
// The Elysium version of Janus is hidden for now: its sources stay in src/ (and tested), the site
// as it last ran is tagged elysium-final, and nothing of it is built or served.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

await rm('site/app', { recursive: true, force: true });
await build({
  entryPoints: {
    home: 'src/sol/home-app.mjs',
    explore: 'src/sol/explore-app.mjs',
    launch: 'src/sol/launch-app.mjs',
    coin: 'src/sol/coin-app.mjs',
    me: 'src/sol/me-app.mjs',
    rules: 'src/sol/rules-app.mjs',
    janus: 'src/sol/janus-app.mjs',
    check: 'src/sol/check-app.mjs',
    'janus-setup': 'src/sol/janus-setup-app.mjs',
  },
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  platform: 'browser',
  inject: ['src/sol/buffer-inject.mjs'],
  define: { global: 'globalThis', 'process.env.NODE_ENV': '"production"' },
  outdir: 'site/app',
  chunkNames: 'chunk-[hash]',
  legalComments: 'none',
});
console.log('built site/app/ (home, explore, launch, coin, me, janus, rules, check, janus-setup)');

// The server code (scoreboard, charts), bundled with its packages into one self-contained file for the api/sol functions.
// Vercel's Node can then load it without resolving packages itself (the Pump SDK's packaging trips older Node).
await build({
  entryPoints: ['src/sol/server.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile: 'api/_gen/server.mjs',
  external: ['bufferutil', 'utf-8-validate', 'encoding'], // optional speedups some packages try to load
  // CommonJS names some bundled packages still use (require, __filename, __dirname), defined for the ESM bundle.
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
  legalComments: 'none',
  logLevel: 'error',
});
console.log('built api/_gen/server.mjs');
