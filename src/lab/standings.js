import { MIN_REMAINING } from '../sim/liveMath.js';

// Best-ball lineup score from a set of players' points (used for the live standings: what each team has banked so far).
// Same lineup rules as the simulator: 1 QB, 2 RB, 3 WR, 1 TE, FLEX (RB/WR/TE); superflex pods: 2 WR and a SUPERFLEX (anyone incl. QB).
export function bestBallPoints(items, sf = false) {
  const g = { QB: [], RB: [], WR: [], TE: [] };
  for (const { pos, pts } of items) if (g[pos]) g[pos].push(pts);
  for (const k of Object.keys(g)) g[k].sort((a, b) => b - a);
  const at = (arr, i) => (arr[i] === undefined ? 0 : arr[i]);
  const wReq = sf ? 2 : 3;
  let s = at(g.QB, 0) + at(g.RB, 0) + at(g.RB, 1) + at(g.TE, 0);
  for (let i = 0; i < wReq; i++) s += at(g.WR, i);
  const pool = [...g.RB.slice(2), ...g.WR.slice(wReq), ...g.TE.slice(1)].sort((a, b) => b - a);
  s += at(pool, 0);                                   // FLEX
  if (sf) s += Math.max(at(pool, 1), at(g.QB, 1));    // SUPERFLEX: next best non-QB, or the backup QB
  return s;
}

// The same lineup, slot by slot: [{ slot, item, pts }], item = the player filling it (null = empty slot). Items need { pos, pts }.
export function bestBallLineup(items, sf = false) {
  const by = { QB: [], RB: [], WR: [], TE: [] };
  for (const it of items) if (by[it.pos]) by[it.pos].push(it);
  for (const k of Object.keys(by)) by[k].sort((a, b) => b.pts - a.pts);
  const out = [];
  const take = (slot, it) => out.push({ slot, item: it || null, pts: it ? it.pts : 0 });
  const wReq = sf ? 2 : 3;
  take('QB', by.QB[0]); take('RB', by.RB[0]); take('RB', by.RB[1]);
  for (let i = 0; i < wReq; i++) take('WR', by.WR[i]);
  take('TE', by.TE[0]);
  const pool = [...by.RB.slice(2), ...by.WR.slice(wReq), ...by.TE.slice(1)].sort((a, b) => b.pts - a.pts);
  take('FLEX', pool[0]);
  if (sf) { const q = by.QB[1], p1 = pool[1]; take('SUPERFLEX', q && (!p1 || q.pts > p1.pts) ? q : p1); }
  return out;
}

// What a player still to finish has to score before he adds anything to this lineup (items = the roster WITHOUT him), and what he would replace.
// -> { bar, slot, replaces: item | null (empty slot) } or null if he can't crack a lineup at all.
export function crackBar(items, sf, pos) {
  const base = bestBallPoints(items, sf);
  const probe = { pos, pts: 0, probe: true };
  const gain = (x) => { probe.pts = x; return bestBallPoints([...items, probe], sf) - base; };
  if (gain(300) <= 1e-9) return null;
  let bar = 0;
  if (gain(0.001) <= 1e-9) { let lo = 0, hi = 300; for (let i = 0; i < 45; i++) { const mid = (lo + hi) / 2; if (gain(mid) > 1e-9) hi = mid; else lo = mid; } bar = hi; }
  probe.pts = bar + 0.05;
  const before = bestBallLineup(items, sf), after = bestBallLineup([...items, probe], sf);
  const slot = after.find((l) => l.item === probe);
  const gone = before.find((l) => l.item && !after.some((a) => a.item === l.item));
  return { bar, slot: slot ? slot.slot : null, replaces: gone ? gone.item : null };
}

// Roster players projected for more than 0 points who aren't done: { playing: game in progress, yet: game not started }. No one is in both.
// ids = roster; byId = Map id -> { p, mean, team }; pins = locked final scores; liveMap = in-game entries (on = game in progress; r = share of his
// production left, ~0 once it ends), null when in-game tracking is off; games = schedule [{ away, home, start, state }]; pPlay / mean = your own edits, which win over the defaults.
export function playersLeft(ids, { byId, pins, liveMap, games = [], pPlay, mean, now = Date.now() }) {
  const out = { playing: [], yet: [] };
  const gameOf = new Map();
  games.forEach((g) => { gameOf.set(g.away, g); gameOf.set(g.home, g); });
  for (const id of ids) {
    const p = byId.get(id), a = pins ? pins[id] : undefined;
    if (!p || !p.team || (a !== undefined && a !== null && a !== '' && !Number.isNaN(Number(a)))) continue;
    const chance = pPlay && pPlay[id] !== undefined ? pPlay[id] : p.p, pts = mean && mean[id] !== undefined ? mean[id] : p.mean;
    if (!(chance > 0 && pts > 0)) continue;
    const l = liveMap && liveMap[id], g = gameOf.get(p.team);
    if (l) { if (l.on === undefined ? l.r > MIN_REMAINING * 4 : l.on) out.playing.push(id); continue; }
    if (g && g.state === 'post') continue;                       // over, stats not posted yet
    if (!liveMap && g && g.start <= now) continue;               // tracking off: kicked off, so no longer yet to play
    out.yet.push(id);
  }
  return out;
}

// Live ranking inside one pod. rows = [{ cur, proj }] (points banked so far, simulated final score); k = how many advance.
// Competition ranking (teams level on points share a rank: 1, 2, 2, 4), live ties ordered by projected points.
// margin = live points ahead of the first team out (when in a spot) or behind the last team in (when not).
export function rankPod(rows, k) {
  const v = (x) => Math.round(x * 100);
  const rLive = rows.map((r) => 1 + rows.filter((o) => v(o.cur) > v(r.cur)).length);
  const rProj = rows.map((r) => 1 + rows.filter((o) => v(o.proj) > v(r.proj)).length);
  const tieLive = rows.map((r) => rows.filter((o) => v(o.cur) === v(r.cur)).length > 1);
  const order = rows.map((_, i) => i).sort((a, b) => rLive[a] - rLive[b] || rows[b].proj - rows[a].proj);
  const kk = Math.min(k, rows.length), inLast = order[kk - 1], outFirst = order[kk];
  const inSpot = new Set(order.slice(0, kk));
  return rows.map((r, i) => ({
    rLive: rLive[i], rProj: rProj[i], tieLive: tieLive[i], inSpot: inSpot.has(i),
    margin: inSpot.has(i) ? (outFirst !== undefined ? r.cur - rows[outFirst].cur : null) : r.cur - rows[inLast].cur,
  }));
}
