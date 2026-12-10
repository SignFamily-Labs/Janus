// Solana pages: the header's wallet button connects a Solana wallet instead of an EVM one.
import { h } from '../../site/js/common.js';
import { walletLinks } from './sol-lib.mjs';
import { solWallet } from './wallet.mjs';

const short = (a) => a.slice(0, 4) + '…' + a.slice(-4);

// Connect, or explain how to get a wallet. show(nodes, kind) prints the result where the page wants it.
export async function solConnect(show) {
  try {
    await solWallet.connect();
    show(`${solWallet.name} connected: ${short(solWallet.account)}.`, 'ok');
  } catch (e) {
    if (e.code === 'NO_WALLET') {
      const phone = matchMedia('(max-width: 760px)').matches;
      show([`No Solana wallet in this browser. ${phone ? 'Open Janus inside your wallet app:' : 'Install Phantom, Solflare or Backpack, or open this page in a wallet app:'} `,
        ...walletLinks(location.href).flatMap((l, i) => [i ? ' · ' : '', h('a', { href: l.href, rel: 'noopener', text: l.name })])], 'warn');
    } else show(/reject|denied|cancel/i.test(e.message) ? 'You cancelled in your wallet.' : (e.message || 'The wallet did not connect.'), 'bad');
  }
}

// A small notice under the header, for pages with no status line of their own.
let box = null;
export function notice(msg, kind = '') {
  box ??= document.body.appendChild(h('div', { class: 'solnotice', role: 'status' }));
  const close = h('button', { type: 'button', class: 'x', 'aria-label': 'Close', text: '×', onclick: () => { box.hidden = true; } });
  box.className = 'solnotice ' + kind; box.hidden = false;
  box.replaceChildren(h('p', {}, ...[].concat(msg)), close);
  clearTimeout(box.t);
  if (kind === 'ok') box.t = setTimeout(() => { box.hidden = true; }, 5000);
}

export function solHeader(show = notice) {
  const old = document.getElementById('connect');
  if (!old) return;
  const b = h('button', { class: 'btn', id: 'solconnect', type: 'button' });
  old.replaceWith(b);
  const paint = () => {
    b.textContent = solWallet.account ? short(solWallet.account) : 'Connect wallet';
    b.title = solWallet.account ? `${solWallet.name} · click to disconnect` : 'Connect a Solana wallet';
  };
  b.addEventListener('click', () => (solWallet.account ? solWallet.disconnect() : solConnect(show)));
  window.addEventListener('janus:solwallet', paint);
  paint();
}
