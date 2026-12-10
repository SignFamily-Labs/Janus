import { createPublicClient, createWalletClient, custom, http, defineChain, parseUnits, parseEventLogs, erc20Abi } from 'viem';
import factoryAbi from '../abi/LaunchFactory.json' with { type: 'json' };
import { buildSplit, pickRow, tiersFor, buildParams, valueFor, builderSuffix, ZERO, cleanSocial } from './launch-lib.mjs';
import { mountChrome, wallet, h, sideBadge, fmt } from '../site/js/common.js';
import { coinFace } from '../site/js/coin-mark.js';
import { quoteName, quoteGroup, GROUPS } from '../site/js/data.js';
import { SOCIAL_ICONS } from '../site/js/social-icons.js';

mountChrome('/launch');
const $ = (id) => document.getElementById(id);
const st = { site: null, cfg: null, account: null, quote: null, fee: 20000, win: 0, side: null, image: null, imgUrl: null };
// Creator side of each fee tier below the LP line, in % of volume (Montra docs, Fees).
const CREATOR_SIDE = { 10000: 0.6, 20000: 1.6, 30000: 2.6, 50000: 4.6, 100000: 9.6 };
const MONTRA = 'https://montramarkets.xyz';

const log = (msg, cls = '') => { const p = $('status'); p.textContent = msg; p.className = 'status ' + cls; };
const fail = (e) => { console.error(e); log(String(e?.shortMessage ?? e?.message ?? e), 'bad'); };
const winLabel = (s) => (s === 0 ? 'None' : s >= 60 ? s / 60 + ' min' : s + ' s');
const kind = (q) => quoteGroup(q.symbol);

function chips(box, items, isOn, onPick) {
  box.replaceChildren(...items.map((it) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(isOn(it)), title: it.title ?? null, onclick: () => onPick(it) }, it.label, it.code ? h('small', { text: it.code }) : null)));
}

async function boot() {
  st.site = await (await fetch('site.json', { cache: 'no-store' })).json();
  st.cfg = await (await fetch(st.site.api + '/api/config')).json();
  st.chain = defineChain({ id: st.site.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [st.site.rpc] } } });
  st.pub = createPublicClient({ chain: st.chain, transport: http(st.site.rpc) });
  const btn = $('connect'); const fresh = btn.cloneNode(true); btn.replaceWith(fresh); fresh.addEventListener('click', () => (wallet.account ? wallet.disconnect() : connect()));
  // The header wallet reads the account a moment after load; follow it so the form never misses it.
  window.addEventListener('janus:wallet', () => { if (wallet.account) setAccount(wallet.account, true); else { st.account = null; st.wallet = null; } refresh(); });
  for (const s of ['bull', 'bear']) $('side-' + s).addEventListener('click', () => { st.side = s; refresh(); });
  const q0 = new URLSearchParams(location.search).get('side'); if (q0 === 'bull' || q0 === 'bear') st.side = q0;
  st.quote = st.cfg.quotes.find((q) => q.enabled && q.native);
  for (const f of document.querySelectorAll('.sidecard .face')) f.append(coinFace(f.dataset.face));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = SOCIAL_ICONS[el.dataset.icon] ?? '';
  for (const id of ['name', 'symbol', 'desc', 'buy', 'risk', ...SOCIALS.map((k) => 'soc-' + k)]) $(id).addEventListener('input', refresh);
  $('image').addEventListener('change', (e) => { st.image = e.target.files[0] ?? null; if (st.imgUrl) URL.revokeObjectURL(st.imgUrl); st.imgUrl = st.image ? URL.createObjectURL(st.image) : null; refresh(); });
  $('launch').addEventListener('click', () => {
    if (st.need?.length) {   // say what is missing and take the visitor to the first gap
      const el = $(st.need[0]); el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      (el.matches('input,textarea,button') ? el : el.querySelector('button,input') ?? el).focus({ preventScroll: true });
      $('need').classList.remove('flash'); void $('need').offsetWidth; $('need').classList.add('flash'); return;
    }
    return st.account ? launch() : connect();
  });
  if (wallet.account) setAccount(wallet.account, true);
  if (!st.site.treasury) log('Launching is not open yet. You can still fill the form to preview.', 'warn');
  refresh();
}

function renderPickers() {
  const quotes = st.cfg.quotes.filter((q) => q.enabled);
  const pick = (it) => { st.quote = it.q; const t = tiersFor(st.cfg.configs, it.q.address); if (!t.fees.includes(st.fee)) st.fee = t.fees[0]; if (!t.windows.includes(st.win)) st.win = 0; refresh(); };
  $('pairs').replaceChildren(...GROUPS.map((g) => {
    const list = quotes.filter((q) => quoteGroup(q.symbol) === g);
    if (!list.length) return null;
    const box = h('div', { class: 'chips' });
    chips(box, list.map((q) => ({ q, label: quoteName(q.symbol), code: q.symbol === 'HYPE' ? null : q.symbol.replace('xyz:', ''), title: q.symbol })), (it) => it.q.address === st.quote.address, pick);
    return h('div', { class: 'pgroup' }, h('span', { class: 'pgroup-k', text: g }), box);
  }).filter(Boolean));
  const t = tiersFor(st.cfg.configs, st.quote.address);
  chips($('fees'), t.fees.map((f) => ({ f, label: f / 10000 + '%' })), (it) => it.f === st.fee, (it) => { st.fee = it.f; refresh(); });
  chips($('windows'), t.windows.map((s) => ({ s, label: winLabel(s) })), (it) => it.s === st.win, (it) => { st.win = it.s; refresh(); });
}

const SOCIALS = ['twitter', 'telegram', 'website', 'discord'];
const SOC_LABEL = { twitter: 'X', telegram: 'Telegram', website: 'Website', discord: 'Discord' };
// Clean every link field; returns { links, bad } where bad lists the fields that need fixing.
function readSocials() {
  const links = {}, bad = [];
  for (const k of SOCIALS) {
    const el = $('soc-' + k);
    try { links[k] = cleanSocial(k, el.value); el.removeAttribute('aria-invalid'); el.title = ''; }
    catch (e) { links[k] = ''; bad.push(e.message); el.setAttribute('aria-invalid', 'true'); el.title = e.message; }
  }
  return { links, bad };
}

function refresh() {
  renderPickers();
  const q = st.quote;
  $('pairnote').textContent = /3L$/.test(q.symbol) ? '3x leveraged token: it loses value in choppy markets and a large drop can wipe most of it. Its issuer can replace it.' : kind(q) === 'Stocks' ? 'Stock token: follows US market hours, its pools here are thin, and the issuer can pause it or bar addresses.' : '';
  const cs = CREATOR_SIDE[st.fee]; // percent of volume
  $('feenote').textContent = cs ? `On every $100 traded the creator side earns about $${cs.toFixed(2)}. You keep $${(cs * 0.6).toFixed(2)}, holders get $${(cs * 0.3).toFixed(2)}, Janus gets $${(cs * 0.1).toFixed(2)}.` : '';
  const row = pickRow(st.cfg.configs, { quote: q.address, feePips: st.fee, antiSnipeSeconds: st.win });
  st.row = row;
  $('row').textContent = row ? '' : 'No factory row for this combination.';
  for (const s of ['bull', 'bear']) $('side-' + s).setAttribute('aria-pressed', String(st.side === s));
  // preview
  const nm = $('name').value.trim(), sy = $('symbol').value.trim().replace(/^\$/, '').toUpperCase();
  $('pv-name').textContent = nm || 'Your coin'; $('pv-sym').textContent = '$' + (sy || 'SYMBOL');
  $('pv-side').replaceChildren(sideBadge(st.side));
  if (st.side && $('pcard').dataset.side !== st.side) { $('pcard').dataset.side = st.side; $('pface').replaceChildren(coinFace(st.side)); }
  $('pv-pair').textContent = quoteName(q.symbol);
  $('pv-fee').textContent = st.fee / 10000 + '%'; $('pv-share').textContent = cs ? (cs * 0.6).toFixed(2) + '% of volume' : 'n/a';
  $('pv-buy').textContent = $('buy').value.trim() ? $('buy').value.trim() + ' ' + quoteName(q.symbol) : 'None';
  for (const id of ['pv-av', 'drop-av']) { const a = $(id); a.replaceChildren(); if (st.imgUrl) a.append(h('img', { src: st.imgUrl, alt: '' })); else a.textContent = id === 'pv-av' ? (sy || '?').slice(0, 2) : '+'; }
  const soc = readSocials();
  $('socnote').textContent = soc.bad.join('. ');
  $('pv-links').replaceChildren(...SOCIALS.filter((k) => soc.links[k]).map((k) => h('span', { class: 'pv-link', text: SOC_LABEL[k] })));
  const need = [], at = [];
  const miss = (label, el) => { need.push(label); at.push(el); };
  if (!st.side) miss('pick a side', 'side-bull');
  if (!nm) miss('a name', 'name');
  if (!sy) miss('a symbol', 'symbol');
  if (!st.image) miss('an image', 'image');
  if (!row) miss('a valid pair and fee', 'pairs');
  if (soc.bad.length) miss('fix the links', 'soc-' + SOCIALS.find((k) => $('soc-' + k).getAttribute('aria-invalid') === 'true'));
  if (!$('risk').checked) miss('tick the risk note', 'risk');
  st.need = at;
  const b = $('launch');
  if (!st.site.treasury) { b.disabled = true; b.textContent = 'Launching is not open yet'; $('need').textContent = ''; return; }
  b.disabled = !!st.busy;
  b.textContent = need.length ? 'Launch coin' : st.account ? 'Launch coin' : 'Connect wallet to launch';
  $('need').textContent = need.length ? 'Still needed: ' + need.join(', ') + (st.account ? '.' : ', then connect your wallet.') : st.account ? 'Ready. You will confirm in your wallet.' : 'Everything is filled in. Connect your wallet to launch.';
}

async function ensureChain() {
  const hex = '0x' + st.site.chainId.toString(16);
  try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
  catch { await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: [st.site.rpc] }] }); }
}
function setAccount(acct, fromHeader = false) {
  st.account = acct;
  st.wallet = createWalletClient({ account: acct, chain: st.chain, transport: custom(window.ethereum) });
  if (!fromHeader) { wallet.account = acct; wallet.paint(); }
}
async function connect() {
  try {
    const acct = await wallet.connect();
    if (!acct) throw new Error('No account was shared by the wallet.');
    await ensureChain(); setAccount(acct, true);
    log('Wallet connected on Elysium.', 'ok'); refresh();
  } catch (e) { fail(e); }
}

async function upload() {
  const api = '/montra-api'; // same-origin rewrite: Montra's upload endpoints allow no cross-origin POST
  if (st.image.size > 2 * 1024 * 1024) throw new Error('Image must be 2 MB or less');
  if (!/^image\/(png|jpeg|webp|gif)$/.test(st.image.type)) throw new Error('Image must be PNG, JPEG, WebP or GIF');
  const post = async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error ?? r.statusText); return b; };
  const call = async (step, url, init) => { try { return await post(await fetch(url, init)); } catch (e) { throw new Error(`Upload step "${step}" failed (${e.message}). If this says "Failed to fetch", hard-refresh the page (Cmd+Shift+R).`); } };
  const img = await call('image', api + '/api/metadata/image', { method: 'POST', headers: { 'content-type': st.image.type }, body: st.image });
  const side = st.side === 'bull' ? 'Bull' : 'Bear';
  const description = (($('desc').value.trim() ? $('desc').value.trim() + '\n' : '') + `Side: ${side} · launched on Janus`).slice(0, 500);
  const { links, bad } = readSocials();
  if (bad.length) throw new Error(bad[0]);
  const set = Object.fromEntries(Object.entries(links).filter(([, v]) => v)); // Montra reads twitter/telegram/website/discord from the metadata
  const base = { name: $('name').value.trim(), symbol: $('symbol').value.trim().replace(/^\$/, ''), description, image: img.uri };
  const send = (body) => call('details', api + '/api/metadata', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // If Montra ever refuses the extra link keys, launch anyway: the links still go into the on-chain profile.
  const meta = Object.keys(set).length ? await send({ ...base, ...set }).catch(() => send(base)) : await send(base);
  return { logo: img.uri, metadataURI: meta.uri, description, socials: links };
}

async function launch() {
  try {
    st.busy = true; $('launch').disabled = true; $('success').replaceChildren();
    const row = st.row, q = st.quote;
    const buy = $('buy').value.trim() ? parseUnits($('buy').value.trim(), q.decimals) : 0n;
    // Confirm the signing account now (the visitor pressed Launch), not on page load.
    const live = await wallet.connect();
    if (!live) throw new Error('No account was shared by the wallet.');
    if (live !== st.account) setAccount(live, true);
    const split = buildSplit({ treasury: st.site.treasury, creator: st.account });
    await ensureChain();
    log('Uploading image and details…');
    const up = await upload();
    const params = buildParams({ name: $('name').value, symbol: $('symbol').value, metadataURI: up.metadataURI, logo: up.logo, description: up.description, socials: up.socials, configId: row.id, split, firstBuyAmount: buy });
    const factory = st.cfg.contracts.factory;
    const launchFee = await st.pub.readContract({ address: factory, abi: factoryAbi, functionName: 'launchFee' });
    const value = valueFor(row, launchFee, buy);
    if (q.address.toLowerCase() !== ZERO && buy > 0n) {
      const allowance = await st.pub.readContract({ address: q.address, abi: erc20Abi, functionName: 'allowance', args: [st.account, factory] });
      if (allowance < buy) {
        log(`Approve ${$('buy').value} ${q.symbol} for the first buy in your wallet…`);
        const ah = await st.wallet.writeContract({ address: q.address, abi: erc20Abi, functionName: 'approve', args: [factory, buy] });
        await st.pub.waitForTransactionReceipt({ hash: ah });
      }
    }
    log('Checking the launch (simulation)…');
    const dataSuffix = st.site.builderCode ? builderSuffix(st.site.builderCode) : undefined;
    const { request } = await st.pub.simulateContract({ address: factory, abi: factoryAbi, functionName: 'launch', args: [params], account: st.account, value, ...(dataSuffix ? { dataSuffix } : {}) });
    log('Confirm the launch in your wallet…');
    const hash = await st.wallet.writeContract(request);
    log('Waiting for confirmation…');
    const rc = await st.pub.waitForTransactionReceipt({ hash });
    const [ev] = parseEventLogs({ abi: factoryAbi, eventName: 'TokenLaunched', logs: rc.logs });
    const token = ev?.args?.token?.toLowerCase();
    log('');
    const sym = $('symbol').value.trim().replace(/^\$/, '');
    const text = encodeURIComponent(`Just launched $${sym} on Janus. I picked a side. #Elysium`);
    $('success').replaceChildren(h('div', { class: 'success' }, h('h3', { text: 'Launched.' }), h('p', { class: 'muted', style: 'margin:0', text: `$${sym} is live on Elysium. It can take a minute to show on the board.` }),
      h('div', { class: 'acts' }, token ? h('a', { class: 'btn primary', href: '/coin?a=' + token, text: 'Open your coin' }) : null, token ? h('a', { class: 'btn', href: '/coin?a=' + token, text: 'Open your coin →' }) : null, h('a', { class: 'btn', href: `https://x.com/intent/tweet?text=${text}`, target: '_blank', rel: 'noopener noreferrer', text: 'Share on X ↗' }))));
  } catch (e) { st.busy = false; fail(e); refresh(); }
}

boot().catch(fail);
