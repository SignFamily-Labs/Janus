// Bundles the launch page (viem + our helpers) into site/launch.bundle.js. Everything else is plain static files.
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
console.log('built site/launch.bundle.js');
