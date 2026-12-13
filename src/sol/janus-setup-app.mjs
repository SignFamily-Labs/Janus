// The $JANUS setup page: the team wallet locks $JANUS's creator fee 100% to the rewards wallet (janus-token).
// Reads the coin, simulates the lock, then asks the wallet to sign.
import { page } from './page.mjs';
import { PublicKey, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { h } from '../../site/js/common.js';
import { PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda, feeSharingConfigPda } from './pump.mjs';
import { lockIxs, janusTokenRoute } from './janus-token.mjs';
import { solContext, signFresh, sendAndConfirm, errDetail } from './board.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect } from './header.mjs';
import { isPubkey, solRefusal } from './sol-lib.mjs';

const $ = (id) => document.getElementById(id);
const status = (msg, kind = '') => { const s = $('status'); s.className = 'status ' + kind; s.replaceChildren(...[].concat(msg)); };
let cfg, conn, coin = null;
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const ex = (kind, id) => `${cfg.explorer}/${kind}/${id}${cfg.net === 'devnet' ? '?cluster=devnet' : ''}`;

async function read(mintStr) {
  $('out').replaceChildren(); coin = null;
  if (!isPubkey(mintStr)) { status('That is not a Solana address.', 'bad'); return; }
  history.replaceState(null, '', '?mint=' + mintStr);
  status('Reading the coin…');
  const mint = new PublicKey(mintStr);
  const [curveAcc, scAcc, poolAcc] = await conn.getMultipleAccountsInfo([bondingCurvePda(mint), feeSharingConfigPda(mint), canonicalPumpPoolPda(mint)]);
  if (!curveAcc) { status('There is no coin at this address on ' + cfg.net + '.', 'bad'); return; }
  const curve = PUMP_SDK.decodeBondingCurve(curveAcc);
  if (curve.quoteMint.toBase58() !== '11111111111111111111111111111111') { status('$JANUS must be paired with SOL. This coin is not.', 'bad'); return; }
  let sc = null; try { sc = scAcc && PUMP_SDK.decodeSharingConfig(scAcc); } catch { /* not a sharing config */ }
  if (janusTokenRoute(sc, cfg)) { status('Locked: 100% of this coin’s creator fee goes to the rewards wallet, for good.', 'ok'); done(mintStr, curve.creator.toBase58()); return; }
  if (sc) { status(sc.adminRevoked ? 'This coin’s fees are already locked to other wallets. That cannot be changed.' : 'This coin already has a fee split that is not locked. This page only sets up a coin that has none.', 'bad'); return; }
  coin = { mint, curve, poolAcc: curve.complete ? poolAcc : null, creator: curve.creator.toBase58() };
  render();
}

function render() {
  const me = solWallet.account, isCreator = me === coin.creator;
  const btn = h('button', { class: 'btn primary', type: 'button', text: !me ? 'Connect the team wallet' : isCreator ? 'Lock the fee route' : 'Wrong wallet connected' });
  btn.disabled = !!me && !isCreator;
  btn.addEventListener('click', () => (!me ? solConnect(status).then(render) : lock(btn)));
  status(curveNote(), '');
  $('out').replaceChildren(h('div', { class: 'card' },
    h('p', {}, 'Launched by ', h('span', { class: 'js-addr', text: coin.creator }), '.'),
    h('p', {}, 'Its creator fee will go 100% to the rewards wallet ', h('span', { class: 'js-addr', text: cfg.rewards }), ', locked for good.'),
    me && !isCreator ? h('p', { class: 'note', text: `Connected: ${short(me)}. Connect the wallet that launched the coin, ${short(coin.creator)}.` }) : '',
    h('div', { class: 'acts', style: 'margin-top:14px' }, btn)));
}
const curveNote = () => (coin.curve.complete ? 'Ready. The coin has graduated; the lock covers its pool too.' : 'Ready. The coin is on its bonding curve.');

async function lock(btn) {
  btn.disabled = true; btn.textContent = 'Checking…';
  try {
    const owner = new PublicKey(solWallet.account);
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ...(await lockIxs({ owner, mint: coin.mint, rewards: cfg.rewards, curve: coin.curve, poolAcc: coin.poolAcc }))];
    // Simulate first: a lock that would fail is never put in front of the wallet.
    const test = Object.assign(new Transaction().add(...ixs), { feePayer: owner, recentBlockhash: (await conn.getLatestBlockhash()).blockhash });
    const sim = await conn.simulateTransaction(test);
    if (sim.value.err) throw Object.assign(new Error('Simulation failed: ' + JSON.stringify(sim.value.err)), { logs: sim.value.logs });
    btn.textContent = 'Confirm in wallet…';
    const { signed: [signed], bh } = await signFresh(conn, ({ blockhash }) => [Object.assign(new Transaction().add(...ixs), { feePayer: owner, recentBlockhash: blockhash })],
      (txs) => solWallet.signAll(txs), () => { btn.textContent = 'Approve once more…'; });
    btn.textContent = 'Locking…';
    const { sig } = await sendAndConfirm(conn, signed, bh);
    status(['Locked: 100% of $JANUS’s creator fee goes to the rewards wallet, for good. ', h('a', { href: ex('tx', sig), target: '_blank', rel: 'noopener', text: 'View transaction ↗' })], 'ok');
    done(coin.mint.toBase58(), coin.creator);
  } catch (e) {
    console.error(e);
    status([solRefusal(e).replace('The trade did not go through. Nothing was traded.', 'The lock did not go through. Nothing changed.'), errDetail(e)], 'bad');
    btn.disabled = false; btn.textContent = 'Lock the fee route';
  }
}

function done(mint, team) {
  const known = cfg.janusMint === mint;
  $('out').replaceChildren(h('div', { class: 'card' },
    h('h3', { text: known ? 'All set' : 'Last step' }),
    known ? h('p', { text: 'The site already knows $JANUS. The bot pays out and splits its fees from its next daily run.' })
      : h('p', { text: 'Send these two addresses to be added to the site. Then the bot pays out and splits $JANUS’s fees every day, and the team burns show on the books.' }),
    h('p', {}, '$JANUS mint: ', h('span', { class: 'js-addr', text: mint })),
    h('p', {}, 'Team wallet: ', h('span', { class: 'js-addr', text: team })),
    h('div', { class: 'acts', style: 'margin-top:14px' }, h('a', { class: 'btn', href: '/check?mint=' + mint, text: 'Check $JANUS' }), h('a', { class: 'btn', href: ex('address', mint), target: '_blank', rel: 'noopener', text: 'View coin ↗' }))));
}

page('', status);
(async () => {
  ({ cfg, conn } = await solContext());
  $('form').addEventListener('submit', (e) => { e.preventDefault(); read($('mint').value.trim()).catch((err) => { console.error(err); status('Could not read the coin. Try again.', 'bad'); }); });
  window.addEventListener('janus:solwallet', () => { if (coin) render(); });
  await solWallet.restore();
  const m = new URLSearchParams(location.search).get('mint') ?? cfg.janusMint;
  if (m) { $('mint').value = m; await read(m.trim()); }
})().catch((e) => { console.error(e); status('Could not load. Reload to try again.', 'bad'); });
