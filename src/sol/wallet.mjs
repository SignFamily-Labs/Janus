// Solana wallet for Janus: finds an injected browser wallet (Phantom, Solflare, Backpack),
// connects, signs transactions. On phones with no wallet, callers show walletLinks() instead.

const KEY = 'janus.sol.wallet';

function detect() {
  const w = globalThis.window ?? {};
  const found = [];
  if (w.phantom?.solana?.isPhantom) found.push({ name: 'Phantom', provider: w.phantom.solana });
  if (w.solflare?.isSolflare) found.push({ name: 'Solflare', provider: w.solflare });
  if (w.backpack?.isBackpack) found.push({ name: 'Backpack', provider: w.backpack });
  if (!found.length && w.solana?.connect) found.push({ name: 'Solana wallet', provider: w.solana });
  return found;
}

export const solWallet = {
  account: null,     // base58 address string
  name: null,
  provider: null,
  available: () => detect(),

  async connect(prefer) {
    const list = detect();
    if (!list.length) throw Object.assign(new Error('No Solana wallet in this browser.'), { code: 'NO_WALLET' });
    const pick = list.find((x) => x.name === (prefer ?? localStorage.getItem(KEY))) ?? list[0];
    const res = await pick.provider.connect();
    const pk = res?.publicKey ?? pick.provider.publicKey;
    if (!pk) throw new Error('The wallet did not share an address.');
    this.account = pk.toString(); this.name = pick.name; this.provider = pick.provider;
    localStorage.setItem(KEY, pick.name);
    pick.provider.on?.('accountChanged', (next) => { this.account = next ? next.toString() : null; emit(); });
    pick.provider.on?.('disconnect', () => { this.account = null; emit(); });
    emit();
    return this.account;
  },

  // Reconnect silently if the visitor already trusted this site.
  async restore() {
    const name = localStorage.getItem(KEY);
    const pick = detect().find((x) => x.name === name);
    if (!pick) return null;
    try {
      const res = await pick.provider.connect({ onlyIfTrusted: true });
      const pk = res?.publicKey ?? pick.provider.publicKey;
      if (pk) { this.account = pk.toString(); this.name = pick.name; this.provider = pick.provider; emit(); }
    } catch { /* not trusted yet: stay disconnected */ }
    return this.account;
  },

  async disconnect() {
    try { await this.provider?.disconnect?.(); } catch { /* ignore */ }
    this.account = null; this.provider = null; localStorage.removeItem(KEY); emit();
  },

  // Sign one or more transactions. Sending is done by the caller through its own RPC connection.
  async signAll(txs) {
    if (!this.provider) throw new Error('Connect a wallet first.');
    if (this.provider.signAllTransactions) return this.provider.signAllTransactions(txs);
    const out = [];
    for (const tx of txs) out.push(await this.provider.signTransaction(tx));
    return out;
  },
};

function emit() { globalThis.window?.dispatchEvent(new CustomEvent('janus:solwallet', { detail: solWallet.account })); }
