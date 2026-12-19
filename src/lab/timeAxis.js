// A time axis that skips the dead time between games. The week is split into "game windows" (a run of kickoffs plus the
// few hours it takes to play them); the idle stretches in between are squeezed into thin fixed-width breaks.
// x is in "hours of play", plus a fixed width per break, so the chart's width is spent on what happened during games.
const H = 3600000;
export const GAME_HOURS = 3.75;           // kickoff -> done, for window length
const MERGE_MS = 30 * 60000;              // windows closer than this run together (1:00 / 4:25 / SNF on a Sunday)
const PRE_W = 1.4, BREAK_W = 1.0, POST_W = 1.4;   // widths of the lead-in, each break and the tail, in the same units
const EDGE_SPAN = 12 * H;                 // readings further than this from a window are pinned to the edge of their slice

const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/New_York' });
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
export const etDay = (t) => dayFmt.format(t);
export const etTime = (t) => timeFmt.format(t);
export const etLabel = (t) => `${etDay(t)} ${etTime(t)} ET`;

export function buildAxis(starts) {
  const ks = [...new Set((starts || []).filter((x) => Number.isFinite(x)))].sort((a, b) => a - b);
  if (!ks.length) return null;
  const wins = [];
  for (const k of ks) {
    const end = k + GAME_HOURS * H;
    const cur = wins[wins.length - 1];
    if (cur && k <= cur.end + MERGE_MS) { cur.end = Math.max(cur.end, end); cur.kicks.push(k); } else wins.push({ start: k, end, kicks: [k] });
  }
  let x = PRE_W;
  wins.forEach((w, i) => { w.x0 = x; x += (w.end - w.start) / H; w.x1 = x; if (i < wins.length - 1) x += BREAK_W; });
  const total = x + POST_W;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const first = wins[0], last = wins[wins.length - 1];
  const xOf = (t) => {
    if (t <= first.start) return PRE_W * clamp(1 - (first.start - t) / EDGE_SPAN);
    if (t >= last.end) return last.x1 + POST_W * clamp((t - last.end) / EDGE_SPAN);
    for (let i = 0; i < wins.length; i++) {
      const w = wins[i], nx = wins[i + 1];
      if (t >= w.start && t <= w.end) return w.x0 + (t - w.start) / H;                                   // inside a window: linear in real time
      if (nx && t > w.end && t < nx.start) return w.x1 + BREAK_W * clamp((t - w.end) / (nx.start - w.end));  // inside a break: squeezed
    }
    return total;
  };
  return { windows: wins, total, xOf, preW: PRE_W, breakW: BREAK_W, postW: POST_W, first: first.start, last: last.end };
}
