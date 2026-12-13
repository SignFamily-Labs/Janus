// The launch check page: one coin's setup and what the bot has done for it, day by day (check-lib).
import { mountChrome, h, $ } from '../../site/js/common.js';
import { solHeader } from './header.mjs';
import { solWallet } from './wallet.mjs';
import { solContext } from './board.mjs';
import { isPubkey } from './sol-lib.mjs';
import { checkList, dayReport } from './check-lib.mjs';

mountChrome('');
solHeader();
solWallet.restore();

const MARK = { ok: '✓', bad: '!', wait: '…', off: '–' };
const SAY = { ok: 'Done', bad: 'Needs a fix', wait: 'Not yet', off: 'Not used' };
const status = (text, kind = '') => { const s = $('#status'); s.className = 'status ' + kind; s.textContent = text; };
let cfg = null;
const ex = (sig) => `${cfg.explorer}/tx/${sig}${cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;
const hhmm = (t) => new Date(t).toISOString().slice(11, 16);

async function run(mint) {
  $('#out').replaceChildren();
  if (!isPubkey(mint)) { status('That is not a Solana address.', 'bad'); return; }
  history.replaceState(null, '', '?mint=' + mint);
  status('Reading the chain…');
  const r = await fetch('/api/sol/check?mint=' + encodeURIComponent(mint));
  if (!r.ok) { status('The check could not read the chain just now. Try again in a minute.', 'bad'); return; }
  const d = await r.json(), list = checkList(d), days = dayReport(d);
  const n = (k) => list.filter((c) => c.state === k).length;
  status(d.coin ? `$${d.coin.symbol} · ${d.coin.name}` : 'Checked.', n('bad') ? 'bad' : 'ok');
  const report = days.length
    ? h('div', { style: 'margin-top:44px' },
      h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow', text: 'Daily report' }), h('h2', {}, 'What the bot ', h('em', { text: 'did' })))),
      h('p', { class: 'note', text: 'Times in UTC. Daily run lines cover every Janus coin.' }),
      days.map((day) => h('section', { class: 'ck-day' }, h('h3', { text: day.day }),
        h('ul', {}, day.items.map((it) => h('li', {}, h('time', { datetime: new Date(it.t).toISOString(), text: hhmm(it.t) }), h('span', { text: it.text }),
          h('a', { href: ex(it.sig), target: '_blank', rel: 'noopener', text: 'tx ↗' })))))))
    : d.coin ? h('p', { class: 'note', style: 'margin-top:28px', text: 'Nothing from the bot for this coin yet. The day-by-day report starts with its first payout.' }) : '';
  $('#out').replaceChildren(
    h('p', { class: 'ck-sum', text: `${n('ok')} done · ${n('wait')} not yet · ${n('bad')} to fix · read at ${hhmm(d.at)} UTC` }),
    h('ul', { class: 'ck-list' }, list.map((c) => h('li', { class: c.state },
      h('span', { class: 'ck-mark ' + c.state, role: 'img', 'aria-label': SAY[c.state], title: SAY[c.state], text: MARK[c.state] }),
      h('b', { text: c.title }), c.detail ? h('p', { text: c.detail }) : ''))),
    d.coin ? h('div', { class: 'acts', style: 'margin-top:20px' }, h('a', { class: 'btn', href: '/coin?mint=' + mint, text: 'Open coin page' }), h('a', { class: 'btn', href: '/janus#books', text: 'Public books' })) : '',
    report);
}

(async () => {
  ({ cfg } = await solContext());
  $('#form').addEventListener('submit', (e) => { e.preventDefault(); run($('#mint').value.trim()).catch((err) => { console.error(err); status('The check could not run. Try again.', 'bad'); }); });
  const m = new URLSearchParams(location.search).get('mint');
  if (m) { $('#mint').value = m; await run(m.trim()); }
})().catch((e) => { console.error(e); status('Could not load. Reload to try again.', 'bad'); });
