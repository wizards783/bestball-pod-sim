// Payout structures ("1=5000;2=2500;3-5=1000": dollars per team for each finishing place) and payout distributions.

// text -> dollars by finishing place, index 0 = 1st. Accepts "=" or ":" after the place, and ";", "|" or new lines between
// entries; $ signs, thousands commas and 1st/2nd/3rd are fine. Returns { pays, error }; pays is null if nothing was given.
export function parsePayouts(text) {
  const s = String(text === null || text === undefined ? '' : text).trim();
  if (!s) return { pays: null, error: null };
  const pays = [], seen = new Set();
  for (const raw of s.split(/[;|\n\r]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)(?:st|nd|rd|th)?(?:\s*[-–]\s*(\d+)(?:st|nd|rd|th)?)?\s*[=:]\s*\$?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)$/i.exec(part);
    if (!m) return { pays: null, error: `Couldn't read "${part}". Use place=dollars, for example 1=5000; 2=2500; 3-5=1000.` };
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a, v = Number(m[3].replace(/,/g, ''));
    if (a < 1 || b < a || b > 200000) return { pays: null, error: `"${part}" is not a valid range of places.` };
    for (let r = a; r <= b; r++) { if (seen.has(r)) return { pays: null, error: `Place ${r} is listed twice.` }; seen.add(r); pays[r - 1] = v; }
  }
  for (let i = 0; i < pays.length; i++) if (pays[i] === undefined) pays[i] = 0;
  for (let i = 1; i < pays.length; i++) if (pays[i] > pays[i - 1]) return { pays: null, error: `Place ${i + 1} pays more than place ${i}.` };
  return { pays: pays.length ? pays : null, error: null };
}

export function formatPayouts(pays) {
  if (!pays || !pays.length) return '';
  return tiersOf(pays, pays.length).filter((t) => t.pay > 0).map((t) => `${t.from === t.to ? t.from : `${t.from}-${t.to}`}=${Math.round(t.pay * 100) / 100}`).join('; ');
}

// [{ from, to, pay }] covering places 1..size (places beyond the list pay 0)
export function tiersOf(pays, size) {
  const out = [];
  for (let i = 0; i < size; i++) {
    const pay = (pays && pays[i]) || 0, last = out[out.length - 1];
    if (last && last.pay === pay) last.to = i + 1; else out.push({ from: i + 1, to: i + 1, pay });
  }
  return out;
}

// what a team in place `rank` (1-based) collects when `tied` teams share that place: they split the places they cover
export function payAt(pays, rank, tied = 1) {
  let s = 0;
  for (let r = rank; r < rank + tied; r++) s += (pays && pays[r - 1]) || 0;
  return s / tied;
}

// ---------------------------------------------------------------- distributions of dollars
const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];

// Summary of simulated payouts: mean (EV), median and other quantiles, the chance of $0, and a histogram. Payouts span a huge
// range (a $50 minimum next to a $50,000 first prize), so wide distributions get bins that grow with the amount (10 per tenfold).
export function payoutStats(samples) {
  const n = samples.length;
  const a = Float64Array.from(samples).sort();
  let ev = 0, zero = 0;
  for (let i = 0; i < n; i++) { ev += a[i]; if (a[i] <= 0) zero++; }
  ev /= n;
  const out = { ev, med: at(a, 0.5), q10: at(a, 0.1), q25: at(a, 0.25), q75: at(a, 0.75), q90: at(a, 0.9), q99: at(a, 0.99), max: a[n - 1], pZero: zero / n, pAboveEv: 0, bins: [], log: false };
  let above = 0; for (let i = n - 1; i >= 0 && a[i] >= ev; i--) above++;
  out.pAboveEv = above / n;
  if (zero === n) return out;
  const lo = a[zero], hi = a[n - 1];
  let edges;
  if (hi / lo > 6) {
    out.log = true;
    const f = (v) => Math.floor(Math.log10(v) * 10 + 1e-9);
    const b0 = f(lo), b1 = f(hi);
    edges = Array.from({ length: b1 - b0 + 2 }, (_, i) => 10 ** ((b0 + i) / 10));
  } else {
    const span = Math.max(hi - lo, hi * 0.05), raw = span / 18, p = 10 ** Math.floor(Math.log10(raw));
    const step = p * ([1, 2, 5, 10].find((m) => m * p >= raw) || 10);
    const s0 = Math.floor(lo / step + 1e-9) * step;
    edges = [s0]; while (edges[edges.length - 1] <= hi) edges.push(edges[edges.length - 1] + step);
  }
  const cnt = new Float64Array(edges.length - 1), sum = new Float64Array(edges.length - 1);
  let b = 0;
  for (let i = zero; i < n; i++) { while (b < cnt.length - 1 && a[i] >= edges[b + 1] * (1 - 1e-12)) b++; cnt[b]++; sum[b] += a[i]; }
  out.bins = Array.from(cnt, (c, i) => ({ lo: edges[i], hi: edges[i + 1], p: c / n, avg: c ? sum[i] / c : null }));
  return out;
}
