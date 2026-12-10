// My coins on Solana: the coins this wallet launched (with creator fees to claim) and the Janus coins it holds.
import BN from 'bn.js';
import { PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { page } from './page.mjs';
import { h, $ } from '../../site/js/common.js';
import { solRefusal } from './sol-lib.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect, notice } from './header.mjs';
import { solContext, janusCoins, coinHref, solAvatar, sideBadge, fmtSol, fmtPct } from './board.mjs';

page('/me');
const body = $('#body');
const intro = body.innerHTML === '' ? null : body.firstElementChild;

const table = (head, rows) => h('div', { class: 'tablewrap' }, h('table', {},
  h('thead', {}, h('tr', {}, head.map(([t, n]) => h('th', { class: n ? 'n' : '', text: t })))), h('tbody', {}, rows)));
const coinCell = (c) => h('td', {}, h('div', { class: 'coincell' }, solAvatar(c), h('div', {}, h('a', { href: coinHref(c) }, h('b', { text: c.symbol })), h('small', { text: c.name }))));

async function heldBalances(conn, owner) {
  const res = await Promise.all([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) => conn.getParsedTokenAccountsByOwner(owner, { programId }).catch(() => ({ value: [] }))));
  const out = new Map();
  for (const x of res.flatMap((r) => r.value)) {
    const i = x.account.data.parsed.info;
    out.set(i.mint, (out.get(i.mint) ?? 0) + Number(i.tokenAmount.uiAmount ?? 0));
  }
  return out;
}

async function render() {
  const a = solWallet.account;
  if (!a) { $('#who').textContent = 'Connect a Solana wallet to see the coins you launched, the coins you hold, and the fees you can claim.'; if (intro) body.replaceChildren(intro); return; }
  $('#who').textContent = a;
  body.replaceChildren(h('p', { class: 'muted', text: 'Loading…' }));
  const { conn } = await solContext();
  const owner = new PublicKey(a);
  const [coins, held] = await Promise.all([janusCoins({ fresh: true }), heldBalances(conn, owner)]);
  const mine = coins.filter((c) => c.creator === a);
  const holdings = coins.filter((c) => (held.get(c.mint) ?? 0) > 0).map((c) => ({ ...c, bal: held.get(c.mint), value: held.get(c.mint) * c.price }));
  const toClaim = mine.reduce((n, c) => n + c.creatorFee, 0);

  body.replaceChildren(
    h('div', { class: 'metrics', style: 'margin:0 0 56px' },
      h('div', { class: 'metric' }, h('b', { text: String(mine.length) }), h('span', { text: 'Coins you launched' })),
      h('div', { class: 'metric' }, h('b', { text: String(holdings.length) }), h('span', { text: 'Janus coins you hold' })),
      h('div', { class: 'metric' }, h('b', { text: fmtSol(holdings.reduce((n, x) => n + x.value, 0)) }), h('span', { text: 'Holdings value' })),
      h('div', { class: 'metric' }, h('b', { text: fmtSol(toClaim) }), h('span', { text: 'Creator fees to claim' }))),
    h('h2', { style: 'font-size:var(--fs-40);margin-bottom:20px', text: 'Launched on Janus' }),
    mine.length ? table([['Coin'], ['Side'], ['Market cap', 1], ['To graduation', 1], ['Fees to claim', 1], ['']], mine.map((c) => {
      const btn = h('button', { class: 'btn', type: 'button', text: 'Claim', disabled: c.creatorFee <= 0 ? true : null });
      btn.addEventListener('click', () => claim(c, btn));
      return h('tr', {}, coinCell(c), h('td', {}, sideBadge(c.side)), h('td', { class: 'n', text: fmtSol(c.mcap) }), h('td', { class: 'n', text: fmtPct(c.progress) }), h('td', { class: 'n', text: fmtSol(c.creatorFee) }), h('td', { class: 'n' }, btn));
    })) : h('div', { class: 'empty' }, h('h3', { text: 'Nothing launched yet' }), h('p', { text: 'Pick a side and launch your first coin.' }), h('a', { class: 'btn primary', href: '/launch', text: 'Launch a coin' })),
    h('h2', { style: 'font-size:var(--fs-40);margin:64px 0 20px', text: 'Holdings' }),
    holdings.length ? table([['Coin'], ['Side'], ['Balance', 1], ['Value', 1]], holdings.map((x) => h('tr', {}, coinCell(x), h('td', {}, sideBadge(x.side)),
      h('td', { class: 'n', text: x.bal.toLocaleString('en-US', { maximumFractionDigits: 2 }) }), h('td', { class: 'n', text: fmtSol(x.value) }))))
      : h('div', { class: 'empty' }, h('p', { style: 'margin:0', text: 'This wallet holds no Janus coins.' })),
    h('p', { class: 'note', style: 'margin-top:14px', text: 'Read live from Solana for this address. Values are at the current curve price. Janus only asks your wallet to sign when you press Claim.' }),
  );
}

// Claim this coin's creator share of trading fees, paid in SOL to the creator's wallet.
async function claim(c, btn) {
  const { conn, client } = await solContext();
  btn.disabled = true; btn.textContent = 'Confirm in wallet…';
  try {
    const owner = new PublicKey(solWallet.account);
    const tx = await client.creator.claimCreatorTradingFee({ creator: owner, payer: owner, pool: new PublicKey(c.pool), maxBaseAmount: new BN(c.creatorBaseFee), maxQuoteAmount: new BN(c.creatorQuoteFee) });
    tx.feePayer = owner;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    const [signed] = await solWallet.signAll([tx]);
    btn.textContent = 'Claiming…';
    const sig = await conn.sendRawTransaction(signed.serialize());
    const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (res.value.err) throw new Error('custom program error: ' + JSON.stringify(res.value.err));
    const { cfg } = await solContext();
    notice([`Claimed ${fmtSol(c.creatorFee)} from $${c.symbol}. `, h('a', { href: `${cfg.explorer}/tx/${sig}${cfg.net === 'devnet' ? '?cluster=devnet' : ''}`, target: '_blank', rel: 'noopener noreferrer', text: 'View transaction ↗' })], 'ok');
    await render();
  } catch (e) {
    console.error(e);
    notice(solRefusal(e).replace('The trade did not go through. Nothing was traded.', 'The claim did not go through.'), 'bad');
    btn.disabled = false; btn.textContent = 'Claim';
  }
}

$('#go')?.addEventListener('click', () => solConnect(notice));
window.addEventListener('janus:solwallet', () => render().catch((e) => { console.error(e); body.replaceChildren(h('p', { class: 'note', text: 'Could not load this wallet right now. Reload to try again.' })); }));
