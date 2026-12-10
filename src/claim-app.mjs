// Claim creator fees and holder rewards from Janus. Shares the trade bundle (viem).
// Split slot: FeeSplitter.distribute() then collect(me, 0). Direct recipient: LaunchHook.claim(poolId, me).
// Holders: LaunchToken.claimRewards(); anyone can release the holders' share with LaunchToken.distribute().
import { createPublicClient, createWalletClient, custom, http, defineChain } from 'viem';
import splitAbi from '../abi/FeeSplitter.json' with { type: 'json' };
import tokenAbi from '../abi/LaunchToken.json' with { type: 'json' };
import lensAbi from '../abi/LaunchLens.json' with { type: 'json' };
import hookAbi from '../abi/LaunchHook.json' with { type: 'json' };
import { creatorRoute, holderShare, slotClaimable, splitSteps, worth } from './claim-lib.mjs';
import { formatAmount, refusal } from './trade-lib.mjs';

let clients;
function chainClients(site) {
  if (clients) return clients;
  const chain = defineChain({ id: site.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [site.rpc] } } });
  clients = { chain, pub: createPublicClient({ chain, transport: http(site.rpc) }) };
  return clients;
}

// box: where to draw. compact: one line per claim (portfolio); otherwise a full card section (coin page).
// onEmpty(true|false): tells the caller whether there is anything to show.
export async function mountClaims(box, { coin, wallet, h, site, cfg, quoteLabel, compact = false, onEmpty }) {
  const { chain, pub } = chainClients(site);
  const lens = cfg.contracts.lens, hook = coin.pool?.hook, poolId = coin.poolId, dec = coin.quote.decimals;
  if (!(cfg.contracts.hooks ?? []).map((x) => x.toLowerCase()).includes(String(hook).toLowerCase())) throw new Error('Unknown pool hook');
  const amt = (n) => formatAmount(n, dec) + ' ' + quoteLabel;
  const st = { busy: '', msg: '', kind: '' };

  async function read() {
    const me = wallet.account;
    const route = creatorRoute(coin, me), hs = holderShare(coin);
    const poolClaimable = await pub.readContract({ address: lens, abi: lensAbi, functionName: 'creatorClaimable', args: [hook, poolId] });
    const r = { me, route, poolClaimable, hs };
    const jobs = [];
    if (route?.kind === 'split') jobs.push(pub.readContract({ address: route.splitter, abi: splitAbi, functionName: 'owed', args: [me] }).then((v) => (r.owed = v)));
    if (hs && coin.splitter?.address) jobs.push(pub.readContract({ address: coin.splitter.address, abi: splitAbi, functionName: 'owed', args: [coin.address] }).then((v) => (r.holdersOwed = v)));
    if (me && hs) jobs.push(pub.readContract({ address: coin.address, abi: tokenAbi, functionName: 'earned', args: [me] }).then((v) => (r.earned = v)));
    await Promise.all(jobs);
    r.mine = route ? (route.kind === 'split' ? slotClaimable({ owed: r.owed ?? 0n, poolClaimable, share: route.share }) : poolClaimable) : 0n;
    r.forHolders = hs ? (coin.recipientKind === 'holders' ? poolClaimable : slotClaimable({ owed: r.holdersOwed ?? 0n, poolClaimable, share: hs })) : 0n;
    return r;
  }

  async function send(label, calls) {
    st.busy = label; st.msg = ''; await paint();
    try {
      const account = await wallet.connect();
      await ensureChain();
      const w = createWalletClient({ account, chain, transport: custom(window.ethereum) });
      let last;
      for (const [i, c] of calls.entries()) {
        st.msg = calls.length > 1 ? `Step ${i + 1} of ${calls.length}: confirm in your wallet…` : 'Confirm in your wallet…'; st.kind = ''; await paint(false);
        const { request } = await pub.simulateContract({ account, ...c });
        last = await w.writeContract(request);
        st.msg = 'Waiting for it to land…'; await paint(false);
        const rc = await pub.waitForTransactionReceipt({ hash: last });
        if (rc.status !== 'success') throw new Error('The transaction reverted on chain.');
      }
      st.msg = 'Done. Paid to your wallet.'; st.kind = 'ok'; st.hash = last;
    } catch (e) { console.error(e); st.msg = refusal(e); st.kind = 'bad'; st.hash = null; }
    st.busy = ''; await paint();
  }

  async function ensureChain() {
    const hex = '0x' + site.chainId.toString(16);
    try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
    catch { await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: [site.rpc] }] }); }
  }

  const claimCreator = (r) => {
    if (r.route.kind === 'direct') return send('creator', [{ address: hook, abi: hookAbi, functionName: 'claim', args: [poolId, r.me] }]);
    const steps = splitSteps({ owed: r.owed ?? 0n, poolClaimable: r.poolClaimable }).map((s) => (s === 'distribute'
      ? { address: r.route.splitter, abi: splitAbi, functionName: 'distribute' }
      : { address: r.route.splitter, abi: splitAbi, functionName: 'collect', args: [r.me, 0n] }));
    return send('creator', steps);
  };
  const claimRewards = () => send('rewards', [{ address: coin.address, abi: tokenAbi, functionName: 'claimRewards', args: [] }]);
  const release = () => send('release', [{ address: coin.address, abi: tokenAbi, functionName: 'distribute' }]);

  const who = (r) => (site.treasury && r.me?.toLowerCase() === site.treasury.toLowerCase() ? 'Janus share' : r.route?.kind === 'split' ? `Your creator share (${r.route.share / 100}%)` : 'Your creator fees');

  async function paint(reload = true) {
    if (reload) { try { st.r = await read(); } catch (e) { console.error(e); if (!compact) box.replaceChildren(h('p', { class: 'note', text: 'Fee balances are unavailable right now.' })); onEmpty?.(true); return; } }
    const r = st.r, rows = [];
    const row = (title, value, sub, btn) => h('div', { class: 'crow' }, h('div', {}, h('span', { class: 'clab', text: title }), h('b', { class: 'cval', text: value }), sub ? h('small', { text: sub }) : null), btn);
    const button = (text, on, busyKey, kind = '') => h('button', { type: 'button', class: 'btn ' + (kind || 'primary'), disabled: !!st.busy, text: st.busy === busyKey ? 'Working…' : text, onclick: on });
    if (r.route && worth(r.mine, dec)) {
      const n = r.route.kind === 'split' ? splitSteps({ owed: r.owed ?? 0n, poolClaimable: r.poolClaimable }).length : 1;
      rows.push(row(who(r), amt(r.mine), n > 1 ? 'Two quick transactions: divide the pool’s fees, then pay you.' : null, button('Claim', () => claimCreator(r), 'creator')));
    }
    if (r.earned != null && worth(r.earned, dec)) rows.push(row('Your holder rewards', amt(r.earned), null, button('Claim', claimRewards, 'rewards')));
    if (!compact && r.hs && worth(r.forHolders, dec)) rows.push(row('Waiting to go to holders', amt(r.forHolders), 'Anyone can release it. It then streams to every holder over an hour.', button('Release', release, 'release', 'ghostb')));
    const has = rows.length > 0;
    onEmpty?.(!has);
    if (!has && compact) { box.replaceChildren(); return; }
    const status = st.msg ? h('p', { class: 'cstatus ' + st.kind, role: 'status' }, st.msg, st.hash ? h('a', { href: 'https://elysium.kinetiq.xyz/tx/' + st.hash, target: '_blank', rel: 'noopener noreferrer', text: ' View ↗' }) : null) : null;
    box.replaceChildren(...(has ? rows : [h('p', { class: 'note', style: 'margin:0', text: r.me ? 'Nothing to claim on this coin right now.' : 'Connect your wallet to see fees you can claim.' })]), status ?? '');
  }

  window.addEventListener('janus:wallet', () => paint());
  await paint();
}
