// EV history: every team's expected payout, recorded as the live simulations finish, so the week can be charted afterwards.
// Compact on purpose (it lives in localStorage next to the uploaded contests): a 4-byte float per team per snapshot, base64 on disk.
const KEY = 'bestball-history-v2';
const MISSING = NaN;                      // team not present in that snapshot (e.g. uploaded later)
const MIN_GAP_MS = 4 * 60000;             // while a game is on, keep a snapshot at most this often

const dec = (v) => (Number.isNaN(v) ? null : v);

export const emptyHistory = (season, week) => ({ v: 2, season, week, dk: { keys: [], snaps: [] }, ud: { keys: [], snaps: [] } });

function toB64(f32) { const u8 = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(s) { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Float32Array(u.buffer); }

export function loadHistory(season, week, storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage.getItem(KEY));
    if (!raw || raw.v !== 2 || raw.season !== season || raw.week !== week) return emptyHistory(season, week);
    const out = emptyHistory(season, week);
    for (const f of ['dk', 'ud']) {
      const r = raw[f] || { keys: [], snaps: [] };
      out[f] = { keys: r.keys || [], snaps: (r.snaps || []).map((s) => ({ t: s.t, rec: s.rec, fin: s.fin, ip: s.ip, a: fromB64(s.a) })) };
    }
    return out;
  } catch (e) { return emptyHistory(season, week); }
}

const ser = (h) => JSON.stringify({ v: 2, season: h.season, week: h.week, ...Object.fromEntries(['dk', 'ud'].map((f) => [f, { keys: h[f].keys, snaps: h[f].snaps.map((s) => ({ t: s.t, rec: s.rec, fin: s.fin, ip: s.ip, a: toB64(s.a) })) }])) });

// Returns the history actually kept (thinned if the browser's storage was full), or null if nothing could be saved.
export function saveHistory(h, storage = globalThis.localStorage) {
  let cur = h;
  for (let attempt = 0; attempt < 7; attempt++) {
    try { storage.setItem(KEY, ser(cur)); return cur; } catch (e) { /* quota: drop every other snapshot (keeping first and last) and retry */ }
    cur = { ...cur };
    for (const f of ['dk', 'ud']) { const sn = cur[f].snaps; cur[f] = { keys: cur[f].keys, snaps: sn.filter((_, i) => i === 0 || i === sn.length - 1 || i % 2 === 0) }; }
  }
  return null;
}

// Add one snapshot for a format. keys/probs are parallel arrays (team key, expected payout). meta = { t, rec, fin, ip }:
//   t = when the sim finished, rec = signature of the live state it used, fin = games' final scores locked, ip = games in progress.
// Returns the same object if the snapshot is not worth keeping (nothing new in the live state, or too soon after the last one).
export function recordSnapshot(h, fmt, keys, probs, meta) {
  const cur = h[fmt];
  const last = cur.snaps[cur.snaps.length - 1];
  if (last) {
    if (meta.t <= last.t) return h;
    const same = last.rec === meta.rec && last.fin === meta.fin && last.ip === meta.ip;
    if (same) return h;
    if (meta.t - last.t < MIN_GAP_MS && last.fin === meta.fin && last.ip === meta.ip) return h;
  }
  const { rk, snaps, a } = withKeys(cur, keys, probs);
  return { ...h, [fmt]: { keys: rk, snaps: [...snaps, { t: meta.t, rec: meta.rec, fin: meta.fin, ip: meta.ip, a }] } };
}

// Team list grown to include any new keys (older readings get "missing" for them) plus the new reading's row.
function withKeys(cur, keys, probs) {
  const idx = new Map(cur.keys.map((k, i) => [k, i]));
  let rk = cur.keys, snaps = cur.snaps;
  const fresh = keys.filter((k) => !idx.has(k));
  if (fresh.length) {
    fresh.forEach((k) => idx.set(k, idx.size));
    rk = cur.keys.concat(fresh);
    snaps = snaps.map((s) => { const a = new Float32Array(rk.length).fill(MISSING); a.set(s.a); return { ...s, a }; });
  }
  const a = new Float32Array(rk.length).fill(MISSING);
  keys.forEach((k, i) => { a[idx.get(k)] = probs[i]; });
  return { rk, snaps, a };
}

export const BASELINE = 'baseline';
// A reading reconstructed after the fact (a re-simulation of the state at some past moment), put in time order.
// meta = { t, rec, fin, ip }; a no-op if a reading with the same rec tag is already there.
export function insertReading(h, fmt, keys, probs, meta) {
  const cur = h[fmt];
  if (cur.snaps.some((s) => s.rec === meta.rec)) return h;
  const { rk, snaps, a } = withKeys(cur, keys, probs);
  let t = meta.t;
  while (snaps.some((s) => s.t === t)) t += 1;
  const snap = { t, rec: meta.rec, fin: meta.fin, ip: meta.ip || 0, a };
  const at = snaps.findIndex((s) => s.t > t);
  const out = at < 0 ? [...snaps, snap] : [...snaps.slice(0, at), snap, ...snaps.slice(at)];
  return { ...h, [fmt]: { keys: rk, snaps: out } };
}

// [{ t, p }] for one team, oldest first.
export function seriesFor(h, fmt, key) {
  const cur = h[fmt];
  const j = cur.keys.indexOf(key);
  if (j < 0) return [];
  const out = [];
  for (const s of cur.snaps) { const p = dec(s.a[j]); if (p !== null) out.push({ t: s.t, p }); }
  return out;
}

// Combined expected payout over time for a set of teams (usually "my teams"), across formats.
// Each format is a step function between its snapshots; the combined line starts once every format has a first reading.
export function sumSeries(h, parts) {
  const per = parts.map(({ fmt, keys }) => {
    const cur = h[fmt]; const js = keys.map((k) => cur.keys.indexOf(k)).filter((j) => j >= 0);
    return cur.snaps.map((s) => ({ t: s.t, v: js.reduce((a, j) => a + (dec(s.a[j]) || 0), 0) }));
  }).filter((x) => x.length);
  if (!per.length) return [];
  const start = Math.max(...per.map((x) => x[0].t));
  const ts = [...new Set(per.flatMap((x) => x.map((p) => p.t)))].filter((t) => t >= start).sort((a, b) => a - b);
  const ptr = per.map(() => 0);
  return ts.map((t) => {
    let v = 0;
    per.forEach((x, i) => { while (ptr[i] + 1 < x.length && x[ptr[i] + 1].t <= t) ptr[i]++; v += x[ptr[i]].v; });
    return { t, p: v };
  });
}

export const snapshotCount = (h) => h.dk.snaps.length + h.ud.snaps.length;
