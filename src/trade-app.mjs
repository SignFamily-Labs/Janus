// Buy and sell a coin on its own pool, from the coin page. Bundled into site/trade.bundle.js (viem lives here).
// Trades go through Montra's LaunchRouter: quoteExactIn for an exact preview, swapExactIn with a minimum and a deadline.
import { createPublicClient, createWalletClient, custom, http, defineChain, erc20Abi } from 'viem';
import routerAbi from '../abi/LaunchRouter.json' with { type: 'json' };
import { ZERO, poolKey, direction, minOut, parseAmount, formatAmount, refusal } from './trade-lib.mjs';
export { mountClaims } from './claim-app.mjs';

const GAS_RESERVE = 5n * 10n ** 15n; // keep 0.005 HYPE for gas when someone presses Max on a HYPE buy
const SLIPS = [50, 100, 300];

// coin: the API token record. wallet: the page's shared wallet. h: the DOM builder. names: quote display name.
export async function mountTrade(box, { coin, wallet, h, quoteLabel, site, cfg, onTraded }) {
  const chain = defineChain({ id: site.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [site.rpc] } } });
  const pub = createPublicClient({ chain, transport: http(site.rpc) });
  const router = cfg.contracts.router;
  const key = poolKey(coin);
  // Only trade pools whose hook Montra lists as its own.
  if (!(cfg.contracts.hooks ?? []).map((x) => x.toLowerCase()).includes(key.hooks.toLowerCase())) throw new Error('Unknown pool hook');

  const st = { side: 'buy', slip: 100, quote: null, quoting: 0, busy: false, bal: { in: null, coin: null, quote: null }, allowance: null, timer: 0 };
  const sym = { buy: quoteLabel, sell: coin.symbol };
  const isNative = (a) => a.toLowerCase() === ZERO;

  // --- elements
  const tabBuy = h('button', { type: 'button', class: 'tt buy', role: 'tab', text: 'Buy' });
  const tabSell = h('button', { type: 'button', class: 'tt sell', role: 'tab', text: 'Sell' });
  const amount = h('input', { class: 'tamt', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.0', 'aria-label': 'Amount' });
  const unit = h('span', { class: 'tunit' });
  const balLine = h('button', { type: 'button', class: 'tbal' });
  const quick = h('div', { class: 'tquick' });
  const outVal = h('b', { class: 'tout', text: '0' });
  const outUnit = h('span', { class: 'tunit' });
  const minLine = h('span', { class: 'tmin' });
  const slipBox = h('div', { class: 'tslip' });
  const go = h('button', { type: 'button', class: 'btn primary lg tgo' });
  const status = h('p', { class: 'tstatus', role: 'status' });

  box.replaceChildren(
    h('div', { class: 'ttabs', role: 'tablist' }, tabBuy, tabSell, h('i', { class: 'tind', 'aria-hidden': 'true' })),
    h('label', { class: 'tfield' }, h('span', { class: 'tlab' }, h('span', { text: 'You pay' }), balLine), h('span', { class: 'trow' }, amount, unit), quick),
    h('div', { class: 'tarrow', 'aria-hidden': 'true', text: '↓' }),
    h('div', { class: 'tfield out' }, h('span', { class: 'tlab' }, h('span', { text: 'You get, about' }), minLine), h('span', { class: 'trow' }, outVal, outUnit)),
    h('div', { class: 'tmeta' }, h('span', { class: 'tlab', text: 'Slippage' }), slipBox),
    go, status,
    h('p', { class: 'note tnote', text: `Trades the coin's own pool on Elysium. The ${(coin.pool.totalFeePips ?? coin.totalFeePips ?? 0) / 10000}% pool fee is included in the quote.` }));

  const setStatus = (text, kind = '') => { status.textContent = text; status.className = 'tstatus ' + kind; };
  const dir = () => direction(coin, st.side);

  async function balances() {
    const a = wallet.account; if (!a) { st.bal = { in: null }; return; }
    const read = (token) => (isNative(token) ? pub.getBalance({ address: a }) : pub.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [a] }));
    const d = dir();
    const [bi, al] = await Promise.all([read(d.input), isNative(d.input) ? null : pub.readContract({ address: d.input, abi: erc20Abi, functionName: 'allowance', args: [a, router] })]);
    st.bal.in = bi; st.allowance = al;
  }

  function paint() {
    const d = dir(), buy = st.side === 'buy';
    tabBuy.setAttribute('aria-selected', String(buy)); tabSell.setAttribute('aria-selected', String(!buy));
    box.dataset.side = st.side;
    unit.textContent = sym[st.side]; outUnit.textContent = buy ? coin.symbol : quoteLabel;
    balLine.textContent = st.bal.in == null ? '' : 'Balance ' + formatAmount(st.bal.in, d.inDecimals);
    balLine.title = st.bal.in == null ? '' : 'Use the whole balance';
    quick.replaceChildren(...(st.bal.in ? [25, 50, 100].map((p) => h('button', { type: 'button', class: 'chip', text: p === 100 ? 'Max' : p + '%', onclick: () => fill(p) })) : []));
    slipBox.replaceChildren(...SLIPS.map((s) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.slip === s), text: s / 100 + '%', onclick: () => { st.slip = s; paint(); } })));
    const q = st.quote, amt = parseAmount(amount.value, d.inDecimals);
    outVal.textContent = q ? formatAmount(q.out, d.outDecimals) : st.quoting ? '…' : '0';
    minLine.textContent = q ? 'at least ' + formatAmount(minOut(q.out, st.slip), d.outDecimals) : '';
    // the one button: connect, approve, trade
    const verb = buy ? `Buy ${coin.symbol}` : `Sell ${coin.symbol}`;
    let label = verb, off = false;
    if (!wallet.account) label = 'Connect wallet';
    else if (!amt) { label = 'Enter an amount'; off = true; }
    else if (st.bal.in != null && amt > st.bal.in) { label = `Not enough ${sym[st.side]}`; off = true; }
    else if (!q) { label = st.quoting ? 'Getting a price…' : verb; off = true; }
    else if (!isNative(d.input) && st.allowance != null && st.allowance < amt) label = `Approve ${sym[st.side]}, then ${buy ? 'buy' : 'sell'}`;
    go.textContent = st.busy ? 'Confirm in your wallet…' : label;
    go.disabled = st.busy || off;
    go.classList.toggle('bear', !buy);
  }

  function fill(p) {
    const d = dir(); let n = (st.bal.in * BigInt(p)) / 100n;
    if (p === 100 && isNative(d.input)) n = n > GAS_RESERVE ? n - GAS_RESERVE : 0n;
    amount.value = n > 0n ? formatAmount(n, d.inDecimals, d.inDecimals).replace(/,/g, '') : '';
    requote();
  }

  async function quoteNow(amt) {
    const d = dir();
    const { result } = await pub.simulateContract({ address: router, abi: routerAbi, functionName: 'quoteExactIn', args: [key, d.zeroForOne, amt] });
    return result;
  }

  function requote() {
    clearTimeout(st.timer); st.quote = null; setStatus('');
    const amt = parseAmount(amount.value, dir().inDecimals);
    if (!amt) { st.quoting = 0; paint(); return; }
    const ticket = ++st.quoting; paint();
    st.timer = setTimeout(async () => {
      try { const out = await quoteNow(amt); if (ticket === st.quoting) { st.quote = { amt, out }; st.quoting = 0; } }
      catch (e) { if (ticket === st.quoting) { st.quoting = 0; setStatus(refusal(e), 'bad'); } }
      paint();
    }, 300);
  }

  async function trade() {
    if (!wallet.account) { try { await wallet.connect(); } catch (e) { setStatus(refusal(e), 'bad'); } return; }
    const d = dir(), amt = parseAmount(amount.value, d.inDecimals); if (!amt) return;
    st.busy = true; paint();
    try {
      const account = await wallet.connect(); // confirm the signer now that they pressed the button
      await ensureChain();
      const w = createWalletClient({ account, chain, transport: custom(window.ethereum) });
      if (!isNative(d.input)) {
        const have = await pub.readContract({ address: d.input, abi: erc20Abi, functionName: 'allowance', args: [account, router] });
        if (have < amt) {
          setStatus(`Approve ${sym[st.side]} in your wallet (one time for this amount)…`);
          const ah = await w.writeContract({ address: d.input, abi: erc20Abi, functionName: 'approve', args: [router, amt] });
          await pub.waitForTransactionReceipt({ hash: ah });
        }
      }
      // quote again at the latest block, then send at once with a short deadline
      setStatus('Checking the price…');
      const out = await quoteNow(amt);
      const block = await pub.getBlock();
      const { request } = await pub.simulateContract({
        account, address: router, abi: routerAbi, functionName: 'swapExactIn',
        args: [{ key, zeroForOne: d.zeroForOne, amountIn: amt, minAmountOut: minOut(out, st.slip), recipient: account, deadline: block.timestamp + 120n }],
        value: isNative(d.input) ? amt : 0n,
      });
      setStatus('Confirm the trade in your wallet…');
      const hash = await w.writeContract(request);
      setStatus('Sent. Waiting for it to land…');
      const rc = await pub.waitForTransactionReceipt({ hash });
      if (rc.status !== 'success') throw new Error('The trade reverted on chain.');
      const link = h('a', { href: 'https://elysium.kinetiq.xyz/tx/' + hash, target: '_blank', rel: 'noopener noreferrer', text: 'View transaction ↗' });
      status.className = 'tstatus ok';
      status.replaceChildren(`${st.side === 'buy' ? 'Bought' : 'Sold'}. `, link);
      amount.value = ''; st.quote = null;
      onTraded?.();
    } catch (e) { console.error(e); setStatus(refusal(e), 'bad'); }
    st.busy = false;
    await balances().catch(() => {}); paint();
  }

  async function ensureChain() {
    const hex = '0x' + site.chainId.toString(16);
    try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
    catch { await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: [site.rpc] }] }); }
  }

  const switchTo = (s) => { if (st.side === s) return; st.side = s; amount.value = ''; st.quote = null; setStatus(''); balances().catch(() => {}).then(paint); paint(); };
  tabBuy.addEventListener('click', () => switchTo('buy'));
  tabSell.addEventListener('click', () => switchTo('sell'));
  amount.addEventListener('input', requote);
  balLine.addEventListener('click', () => st.bal.in && fill(100));
  go.addEventListener('click', trade);
  window.addEventListener('janus:wallet', () => balances().catch(() => {}).then(paint));
  if (new URLSearchParams(location.search).get('side') === 'sell') st.side = 'sell';
  paint();
  await balances().catch(() => {}); paint();
}
