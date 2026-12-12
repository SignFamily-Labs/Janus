// A coin's market cap over time, from its trades: each trade's record gives the price right after it, and the price
// holds until the next trade. Pure, so the server and the page shape the same series.

// trades: [{ sig, time, price, side, sol (bigint, smallest unit of the pair), trader, launch }]; start: { t, price } or
// null (the price before the first trade); supply: whole tokens; decimals: the pair's (9 for SOL, 8 for a stock).
// Returns points oldest first: { t, mcap, sig?, side?, sol?, trader? }, in pair units.
export function chartSeries({ trades, start = null, supply, decimals = 9 }) {
  const seen = new Set(), pts = [];
  for (const x of trades) {
    if (!x || x.price == null || seen.has(x.sig)) continue;
    seen.add(x.sig);
    pts.push({ t: x.time, mcap: x.price * supply, sig: x.sig, side: x.launch ? 'launch' : x.side, sol: Number(x.sol) / 10 ** decimals, trader: x.trader });
  }
  pts.sort((a, b) => a.t - b.t || 0);
  if (start && start.price != null && (!pts.length || start.t <= pts[0].t)) pts.unshift({ t: start.t, mcap: start.price * supply, side: 'start' });
  return pts;
}

// The part of a series inside [from, now], starting with the value it had at `from` (the last point before it).
export function inRange(points, from, now) {
  if (from == null) return points.concat(points.length ? [{ t: now, mcap: points.at(-1).mcap, side: 'now' }] : []);
  const before = points.filter((p) => p.t < from).at(-1);
  const inside = points.filter((p) => p.t >= from && p.t <= now);
  const out = (before ? [{ t: from, mcap: before.mcap, side: 'carry' }] : []).concat(inside);
  return out.length ? out.concat([{ t: now, mcap: out.at(-1).mcap, side: 'now' }]) : out;
}

// Clean y-axis ticks: about `count` steps of 1, 2 or 5 × a power of ten, covering [lo, hi].
export function niceTicks(lo, hi, count = 4) {
  if (!(hi > lo)) { const pad = Math.abs(hi) * 0.1 || 1; lo -= pad; hi += pad; }
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).reduce((best, s) => (Math.abs(Math.log(s / raw)) < Math.abs(Math.log(best / raw)) ? s : best));
  const first = Math.floor(lo / step) * step, out = [];
  for (let v = first; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(12));
  if (out.at(-1) < hi) out.push(+(out.at(-1) + step).toPrecision(12));
  return out;
}
