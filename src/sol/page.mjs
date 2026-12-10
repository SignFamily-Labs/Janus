// Every Solana page starts here: Node's Buffer for web3.js, the shared header and footer, the Solana wallet button.
import './buffer-shim.mjs';
import { mountChrome } from '../../site/js/common.js';
import { solHeader, notice } from './header.mjs';
import { solWallet } from './wallet.mjs';

export function page(active, show = notice) {
  mountChrome(active);
  solHeader(show);
  solWallet.restore();
}
