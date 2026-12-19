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
