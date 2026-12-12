// The coin page's market-cap chart: one step line (the price holds between trades), recessive grid, a crosshair that
// snaps to the nearest trade, range presets above. Plain SVG, no chart library. The trades list below is its table.
import { h } from '../../site/js/common.js';
import { inRange, niceTicks } from './chart-lib.mjs';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const RANGES = [['1h', '1H', 3600e3], ['6h', '6H', 6 * 3600e3], ['24h', '24H', 24 * 3600e3], ['all', 'All', null]];

// Amounts in the coin's pair (SOL or a stock) on the axis and in the headline: readable at any size.
export function fmtMcap(v) {
  if (v >= 1e6) return (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
  if (v >= 1e4) return (v / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'K';
  if (v >= 100) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (v >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (v >= 0.01) return v.toLocaleString('en-US', { maximumFractionDigits: 3 });
  return v === 0 ? '0' : v.toPrecision(2);
}
const sideText = (p) => ({ start: 'Launch price', launch: 'Launch buy', buy: 'Buy', sell: 'Sell' })[p.side] ?? '';

export function priceChart(unit = 'SOL') {
  const st = { range: 'all', points: [], who: (a) => a, focus: -1, unit };
  const value = h('b', { class: 'pc-val' }), change = h('span', { class: 'pc-chg' });
  const chips = h('div', { class: 'chips pc-ranges', role: 'group', 'aria-label': 'Time range' });
  const plot = h('div', { class: 'pc-plot', tabindex: '0', role: 'img' });
  const tip = h('div', { class: 'pc-tip', hidden: true });
  const empty = h('p', { class: 'note', text: 'Loading…' });
  const el = h('div', { class: 'card pc' },
    h('div', { class: 'pc-head' }, h('div', {}, h('h3', { text: 'Market cap' }), h('div', { class: 'pc-now' }, value, change)), chips),
    h('div', { class: 'pc-box' }, plot, tip), empty);
  let view = [], geo = null;

  function paintChips() {
    chips.replaceChildren(...RANGES.map(([k, label]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.range === k), text: label,
      onclick: () => { st.range = k; st.focus = -1; paintChips(); draw(); } })));
  }

  function draw() {
    const now = Date.now(), span = RANGES.find((r) => r[0] === st.range)[2];
    view = inRange(st.points, span ? now - span : null, now);
    tip.hidden = true;
    if (!st.points.length) { plot.replaceChildren(); value.textContent = ''; change.textContent = ''; empty.hidden = false; empty.textContent = 'No trades yet. The chart starts with the first one.'; return; }
    empty.hidden = true;
    const last = st.points.at(-1).mcap, first = view[0]?.mcap ?? last;
    value.textContent = fmtMcap(last) + ' ' + st.unit;
    const pct = first > 0 ? (last / first - 1) * 100 : 0, label = st.range === 'all' ? 'since launch' : 'in ' + st.range.toUpperCase();
    change.className = 'pc-chg ' + (pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : '');
    change.textContent = (pct > 0.05 ? '▲ +' : pct < -0.05 ? '▼ ' : '') + pct.toLocaleString('en-US', { maximumFractionDigits: Math.abs(pct) < 10 ? 1 : 0 }) + '% ' + label;

    const W = Math.max(280, plot.clientWidth || 600), H = W < 520 ? 190 : 230;
    const pad = { l: 4, r: 54, t: 12, b: 26 }, iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const vals = view.map((p) => p.mcap), ticks = niceTicks(Math.min(...vals), Math.max(...vals), 4);
    const y0 = ticks[0], y1 = ticks.at(-1), t0 = view[0].t, t1 = Math.max(view.at(-1).t, t0 + 1);
    const X = (t) => pad.l + ((t - t0) / (t1 - t0)) * iw, Y = (v) => pad.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
    geo = { X, Y, pad, iw, ih, W, H };
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, 'aria-hidden': 'true' });
    for (const v of ticks) {
      svg.append(s('line', { x1: pad.l, x2: pad.l + iw, y1: Y(v), y2: Y(v), class: 'pc-grid' }));
      const tx = s('text', { x: pad.l + iw + 8, y: Y(v) + 4, class: 'pc-ax' }); tx.textContent = fmtMcap(v); svg.append(tx);
    }
    const day = t1 - t0 > 20 * 3600e3, fmtT = (t) => new Date(t).toLocaleString(undefined, day ? { month: 'short', day: 'numeric', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
    const nx = W < 520 ? 3 : 4;
    for (let i = 0; i < nx; i++) {
      const t = t0 + ((t1 - t0) * i) / (nx - 1), tx = s('text', { x: X(t), y: H - 6, class: 'pc-ax', 'text-anchor': i === 0 ? 'start' : i === nx - 1 ? 'end' : 'middle' });
      tx.textContent = fmtT(t); svg.append(tx);
    }
    let d = `M${X(view[0].t)},${Y(view[0].mcap)}`;
    for (const p of view.slice(1)) d += `H${X(p.t)}V${Y(p.mcap)}`;
    svg.append(s('path', { d, class: 'pc-line' }));
    const cross = s('line', { class: 'pc-cross', y1: pad.t, y2: pad.t + ih, visibility: 'hidden' });
    const dot = s('circle', { class: 'pc-dot', r: 4, visibility: 'hidden' });
    svg.append(cross, dot);
    geo.cross = cross; geo.dot = dot;
    plot.replaceChildren(svg);
    plot.setAttribute('aria-label', `Market cap ${label}: from ${fmtMcap(first)} to ${fmtMcap(last)} ${st.unit}. Each trade is listed in the Trades table.`);
  }

  // The trades in view a reader can land on (not the carried-in or held-to-now ends).
  const marks = () => view.filter((p) => p.side !== 'carry' && p.side !== 'now');
  function show(i) {
    const m = marks(); if (!geo || !m.length) return;
    st.focus = Math.max(0, Math.min(m.length - 1, i));
    const p = m[st.focus], x = geo.X(p.t), y = geo.Y(p.mcap);
    for (const [k, v] of [['x1', x], ['x2', x]]) geo.cross.setAttribute(k, v);
    geo.dot.setAttribute('cx', x); geo.dot.setAttribute('cy', y);
    geo.cross.setAttribute('visibility', 'visible'); geo.dot.setAttribute('visibility', 'visible');
    const what = p.side === 'start' ? 'Before the first trade' : `${sideText(p)} · ${p.sol.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${st.unit} · ${st.who(p.trader)}`;
    tip.replaceChildren(h('small', { text: new Date(p.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
      h('b', { text: fmtMcap(p.mcap) + ' ' + st.unit }), h('span', { text: what }));
    tip.hidden = false;
    const scale = plot.clientWidth / geo.W, left = x * scale, tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(plot.clientWidth - tw, left - tw / 2)) + 'px';
    tip.style.top = Math.max(0, y * scale - tip.offsetHeight - 14) + 'px';
  }
  function hide() { st.focus = -1; tip.hidden = true; if (geo) { geo.cross.setAttribute('visibility', 'hidden'); geo.dot.setAttribute('visibility', 'hidden'); } }
  plot.addEventListener('pointermove', (e) => {
    const m = marks(); if (!geo || !m.length) return;
    const r = plot.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * geo.W;
    let best = 0; m.forEach((p, i) => { if (Math.abs(geo.X(p.t) - x) < Math.abs(geo.X(m[best].t) - x)) best = i; });
    show(best);
  });
  plot.addEventListener('pointerleave', hide);
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (e) => {
    const m = marks(); if (!m.length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); show(st.focus < 0 ? m.length - 1 : st.focus + (e.key === 'ArrowRight' ? 1 : -1)); }
    else if (e.key === 'Home') { e.preventDefault(); show(0); } else if (e.key === 'End') { e.preventDefault(); show(m.length - 1); } else if (e.key === 'Escape') hide();
  });
  let raf = 0;
  new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }).observe(plot);

  paintChips();
  return {
    el,
    // points: chartSeries output; who(address) names a trader for the tooltip.
    update(points, who) { st.points = points; if (who) st.who = who; draw(); },
    unavailable() { if (!st.points.length) { empty.hidden = false; empty.textContent = 'The chart is unavailable right now. Try again in a minute.'; } },
  };
}
