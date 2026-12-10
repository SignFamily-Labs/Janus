// $JANUS: the token and the ecosystem. Static page; just the header, wallet and reveal.
import { mountChrome, reveal } from '../../site/js/common.js';
import { solHeader } from './header.mjs';
import { solWallet } from './wallet.mjs';

mountChrome('/janus');
solHeader();
solWallet.restore();
reveal();
