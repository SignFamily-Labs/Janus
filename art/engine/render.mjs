// Renders the engraved Janus art with headless Chrome. Usage: node art/engine/render.mjs [piece ...]
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { execFileSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, '..', 'engraved');
mkdirSync(out, { recursive: true });
// marks.js (ES module) -> a classic script the page can load from file://
const src = (f) => readFileSync(join(here, '..', '..', 'site', 'js', f), 'utf8').replace(/^export /gm, '').replace(/^import .*$/gm, '');
writeFileSync(join(here, 'marks.classic.js'), `var { BULL, BEAR, cnv, layer, relief, light, engrave, janusCoin, svg } = (() => {\n${src('marks.js')}\n${src('engrave-core.js')}\nreturn { BULL, BEAR, cnv, layer, relief, light, engrave, janusCoin, svg };\n})();\n`);
if (process.env.LAB) for (const f of ['page.html', 'engine.js', 'marks.classic.js']) writeFileSync(join(here, '..', '..', 'site', 'lab', f), readFileSync(join(here, f)));
const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const jobs = { bull: [2048, 2048], bear: [2048, 2048], janus: [2048, 2048], pfp: [800, 800], banner: [3000, 1000] };
if (process.env.LAB) process.exit(0);
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(jobs);
for (const p of want) {
  const [w, h] = jobs[p];
  execFileSync(CH, ['--headless=new', `--user-data-dir=${process.env.CHPROF || '/tmp/janus-chrome'}`, '--hide-scrollbars', '--default-background-color=00000000',
    '--virtual-time-budget=60000', `--window-size=${w},${h}`, `--screenshot=${join(out, p + '.png')}`, `file://${join(here, 'page.html')}?piece=${p}&size=${w}`], { stdio: 'ignore', timeout: 180000 });
  console.log('rendered', p);
}
