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
