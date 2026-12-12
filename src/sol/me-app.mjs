// My coins on Solana: the coins this wallet launched (with creator fees to claim) and the Janus coins it holds.
import { PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { creatorVaultPda, ammCreatorVaultPda } from '@pump-fun/pump-sdk';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { page } from './page.mjs';
import { h, $ } from '../../site/js/common.js';
import { solRefusal, DEFAULT_SPLIT } from './sol-lib.mjs';
import { solWallet } from './wallet.mjs';
import { solConnect, notice } from './header.mjs';
import { sendAndConfirm, signFresh, solContext, janusCoins, coinHref, solAvatar, sideBadge, fmtSol, fmtPct } from './board.mjs';
import { pairByKey } from './pairs.mjs';
import { lookupTables } from './jup.mjs';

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
  const mine = await withFees(conn, coins.filter((c) => c.creator === a));
  // value and fees are in each coin's pair; the totals add them up in SOL (a stock coin at its stock's live price).
  const holdings = coins.filter((c) => (held.get(c.mint) ?? 0) > 0).map((c) => ({ ...c, bal: held.get(c.mint), value: held.get(c.mint) * c.price }));
  const inSol = (c, v) => (c.rate == null ? 0 : v * c.rate);
  const toClaim = mine.reduce((n, c) => n + inSol(c, c.creatorFee), 0);

  body.replaceChildren(
    h('div', { class: 'metrics', style: 'margin:0 0 56px' },
      h('div', { class: 'metric' }, h('b', { text: String(mine.length) }), h('span', { text: 'Coins you launched' })),
      h('div', { class: 'metric' }, h('b', { text: String(holdings.length) }), h('span', { text: 'Janus coins you hold' })),
      h('div', { class: 'metric' }, h('b', { text: fmtSol(holdings.reduce((n, x) => n + inSol(x, x.value), 0)) }), h('span', { text: 'Holdings value' })),
      h('div', { class: 'metric' }, h('b', { text: fmtSol(toClaim) }), h('span', { text: 'Your fees waiting' }))),
    h('h2', { style: 'font-size:var(--fs-40);margin-bottom:20px', text: 'Launched on Janus' }),
    mine.length ? table([['Coin'], ['Side'], ['Market cap', 1], ['To graduation', 1], ['Your fees waiting', 1], ['']], mine.map((c) => {
      // After graduation part of the fees waits inside the pool, where it can't be read ahead: payout stays open.
      const btn = h('button', { class: 'btn', type: 'button', text: 'Pay out', disabled: c.creatorFee <= 0 && !c.graduated ? true : null });
      btn.addEventListener('click', () => claim(c, btn));
      return h('tr', {}, coinCell(c), h('td', {}, sideBadge(c.side)), h('td', { class: 'n', text: fmtSol(c.mcap, c.pair) }), h('td', { class: 'n', text: fmtPct(c.progress) }), h('td', { class: 'n', text: fmtSol(c.creatorFee, c.pair) + (c.graduated ? ' + pool fees' : '') }), h('td', { class: 'n' }, btn));
    })) : h('div', { class: 'empty' }, h('h3', { text: 'Nothing launched yet' }), h('p', { text: 'Pick a side and launch your first coin.' }), h('a', { class: 'btn primary', href: '/launch', text: 'Launch a coin' })),
    h('h2', { style: 'font-size:var(--fs-40);margin:64px 0 20px', text: 'Holdings' }),
    holdings.length ? table([['Coin'], ['Side'], ['Balance', 1], ['Value', 1]], holdings.map((x) => h('tr', {}, coinCell(x), h('td', {}, sideBadge(x.side)),
      h('td', { class: 'n', text: x.bal.toLocaleString('en-US', { maximumFractionDigits: 2 }) }), h('td', { class: 'n', text: fmtSol(x.value, x.pair) }))))
      : h('div', { class: 'empty' }, h('p', { style: 'margin:0', text: 'This wallet holds no Janus coins.' })),
    h('p', { class: 'note', style: 'margin-top:14px', }, 'Read live from Solana. Pay out sends a coin’s waiting fees to you, the buyback and Janus at once. ', h('a', { href: '/rules#fees', text: 'How fees work →' })),
  );
}

// Creator fees collect in the coin's creator vault (owned by its sharing config), on the curve itself for trades that
// leave them there until payout (every stock-pair trade, and some SOL trades), and after graduation in the pool's
// creator vault. Your part is 60% of all of it, in the coin's pair: SOL above the vault's rent floor, or the stock in
// the vaults' stock accounts.
const RENT_FLOOR = 890_880;
async function withFees(conn, coins) {
  if (!coins.length) return coins;
  const cfgs = coins.map((c) => new PublicKey(c.sharingConfig)), pairs = coins.map((c) => pairByKey(c.pair));
  const ata = (owner, p) => getAssociatedTokenAddressSync(new PublicKey(p.mint), owner, true, new PublicKey(p.program));
  const [accs, vaults, pools] = await Promise.all([
    conn.getMultipleAccountsInfo(cfgs.map((k) => creatorVaultPda(k))),
    conn.getMultipleParsedAccounts(cfgs.map((k, i) => ata(creatorVaultPda(k), pairs[i]))),
    conn.getMultipleParsedAccounts(cfgs.map((k, i) => ata(ammCreatorVaultPda(k), pairs[i]))),
  ]);
  const amt = (a) => Number(a?.data?.parsed?.info?.tokenAmount?.amount ?? 0);
  return coins.map((c, i) => {
    const p = pairs[i], onCurve = Number(c.curveCreatorFee ?? 0);
    const inVault = p.stock ? amt(vaults.value[i]) : Math.max(0, (accs[i]?.lamports ?? 0) - RENT_FLOOR);
    const waiting = (inVault + onCurve + amt(pools.value[i])) / 10 ** p.decimals;
    return { ...c, feesWaiting: waiting, creatorFee: (waiting * DEFAULT_SPLIT.creator) / 10000 };
  });
}

// Pay out one coin's waiting creator fees to its three shareholders. Anyone may send this; the split is fixed.
async function claim(c, btn) {
  const { conn, sdk, cfg } = await solContext();
  btn.disabled = true; btn.textContent = 'Confirm in wallet…';
  try {
    const owner = new PublicKey(solWallet.account);
    const p = pairByKey(c.pair);
    // A stock coin pays out in the stock, into each wallet's stock account (made if missing; the payer covers rent).
    const res = await sdk.buildDistributeCreatorFeesInstructions(new PublicKey(c.mint), p.stock ? { payer: owner, quoteMint: new PublicKey(p.mint), quoteTokenProgram: new PublicKey(p.program) } : { payer: owner });
    const luts = cfg.lut ? await lookupTables(conn, [cfg.lut]) : [];
    const { signed: [signed], bh } = await signFresh(conn, ({ blockhash }) => [new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: res.instructions }).compileToV0Message(luts))],
      (txs) => solWallet.signAll(txs), () => { btn.textContent = 'Approve once more…'; });
    btn.textContent = 'Paying out…';
    const { sig } = await sendAndConfirm(conn, signed, bh);
    notice([c.graduated ? `Paid out $${c.symbol}'s fees, including the pool's, to all three wallets. ` : `Paid out $${c.symbol}'s fees: about ${fmtSol(c.creatorFee, c.pair)} to you. `, h('a', { href: `${cfg.explorer}/tx/${sig}${cfg.net === 'devnet' ? '?cluster=devnet' : ''}`, target: '_blank', rel: 'noopener noreferrer', text: 'View transaction ↗' })], 'ok');
    await render();
  } catch (e) {
    console.error(e);
    notice(solRefusal(e).replace('The trade did not go through. Nothing was traded.', 'The payout did not go through. Small amounts may be below the minimum; try again after more trading.'), 'bad');
    btn.disabled = false; btn.textContent = 'Pay out';
  }
}

$('#go')?.addEventListener('click', () => solConnect(notice));
window.addEventListener('janus:solwallet', () => render().catch((e) => { console.error(e); body.replaceChildren(h('p', { class: 'note', text: 'Could not load this wallet right now. Reload to try again.' })); }));
