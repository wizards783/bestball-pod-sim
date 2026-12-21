// "What you need": turns a trace of simulated weeks (engine.js, params.trace) for one team in one pod into plain conditions.
// Every condition is a yes/no question about the simulated player scores, answered by conditional probability over the weeks:
//   "Gibbs 17.2+"                      one of your players reaches a score
//   "Jameson Williams held to 9.4"     one of an opponent's players stays under a score
//   "Gibbs to outscore Walker by 3.0" your player vs. an opponent's player (a negative margin reads "no more than 3.0 behind")
//   "the better of Gibbs / Pacheco ..." max() of players who compete for the same lineup slot, on either side
// Only opponents who are themselves at least MIN_OPP likely to reach the goal are compared. A short path of conditions is
// chosen greedily: whichever one most raises the chance of the goal, until it is likely enough.
//
//   trace = { N, team, tot[], cut[], podOf[], scores[] + members[] (your players), others[] (everyone else who can still move) }
//   ctx   = { cur: [banked points per team], names: [team names], oppP: [chance each team reaches the goal], bank?: {playerId: points so far} }

export const MIN_OPP = 0.25;   // only compare against opponents at least this likely to advance (win)
const GOAL_P = 0.5;            // a threshold is where the condition's own result makes the goal a coin flip (when the goal is already
                               // more likely than that, the bar rises to "comfortably safe": see targetFor)
const TRIVIAL = 0.95;          // a condition he meets this often is not a requirement, so it is not shown
const MIN_MASS = 0.03;         // ...and the threshold has to be reachable: at least 3% of weeks
const STOP_P = 0.8;            // stop adding conditions once the goal is this likely
const MAX_STEPS = 3;
const MIN_HIT = 0.02;          // a path must still happen in at least 2% of weeks
const COMPLEX_COST = 0.015;    // each extra player in one condition has to buy at least this much probability

export function goalMask(trace, goal) {
  const { N, tot, cut, team: me, podOf } = trace;
  const T = tot[me], out = new Uint8Array(N);
  if (goal === 'win') {
    for (let s = 0; s < N; s++) {
      let best = -Infinity;
      for (let j = 0; j < tot.length; j++) if (j !== me && tot[j][s] > best) best = tot[j][s];
      out[s] = T[s] >= best ? 1 : 0;
    }
  } else {
    const c = cut[podOf[me]];
    for (let s = 0; s < N; s++) out[s] = T[s] >= c[s] ? 1 : 0;
  }
  return out;
}

const sortedIdx = (arr) => Uint32Array.from({ length: arr.length }, (_, i) => i).sort((a, b) => arr[a] - arr[b]);
const mean = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0; };
const neg = (a) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = -a[i]; return o; };
const fmax = (arrs) => { const o = new Float32Array(arrs[0].length); for (let s = 0; s < o.length; s++) { let m = -Infinity; for (let a = 0; a < arrs.length; a++) if (arrs[a][s] > m) m = arrs[a][s]; o[s] = m; } return o; };
const diff = (a, b) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] - b[i]; return o; };

// my own final score at which the chance of the goal reaches each target (local average over neighbouring weeks)
function scoreNeeded(T, g, targets) {
  const N = T.length, idx = sortedIdx(T), w = Math.max(150, Math.round(N * 0.01));
  const pre = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + g[idx[i]];
  return targets.map((tg) => {
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - w), b = Math.min(N, i + w + 1);
      if ((pre[b] - pre[a]) / (b - a) >= tg) return { x: T[idx[i]], any: i === 0 };
    }
    return null;
  });
}

// For a quantity V (higher is better for me): the value where it makes the goal a coin flip, how often he gets there,
// and what happens on either side. dir = -1 for a quantity I want LOW (an opponent's player): V is negated, results are converted back.
function crossing(vals, g, dir, target = GOAL_P) {
  const V = dir > 0 ? vals : neg(vals), N = V.length;
  const idx = sortedIdx(V);
  if (V[idx[N - 1]] - V[idx[0]] < 0.5) return null;                      // no spread: nothing left to play
  const suf = new Float64Array(N + 1), pre = new Float64Array(N + 1);
  for (let i = N - 1; i >= 0; i--) suf[i] = suf[i + 1] + g[idx[i]];
  for (let i = 0; i < N; i++) pre[i + 1] = pre[i] + g[idx[i]];
  const total = suf[0];
  const minTop = Math.max(150, Math.round(N * MIN_MASS)), w = Math.max(150, Math.round(N * 0.02));
  let need = null, at = -1, ratio = 0;
  for (let i = 0; i <= N - minTop; i++) {
    if (i > 0 && V[idx[i]] === V[idx[i - 1]]) continue;                    // first of a tie group
    const lo = Math.max(0, i - w), hi = Math.min(N, i + w + 1);
    if ((pre[hi] - pre[lo]) / (hi - lo) >= target) { need = V[idx[i]]; at = i; ratio = suf[i] / (N - i); break; }
  }
  const q = (f) => Math.floor(N * f);
  const topP = suf[q(0.75)] / (N - q(0.75)), botP = (total - suf[q(0.25)]) / Math.max(1, q(0.25));
  const out = { lift: topP - botP, need: null, pHit: 0, pAtNeed: 0, pBelow: null };
  if (need !== null) Object.assign(out, { need: dir > 0 ? need : -need, pHit: (N - at) / N, pAtNeed: ratio, pBelow: at > 0 ? (total - suf[at]) / at : null });
  return out;
}

const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

// below even odds the question is "what makes it a coin flip"; above it, "what makes it safe"
export const targetFor = (p) => (p < GOAL_P ? GOAL_P : Math.min(0.9, p + (1 - p) / 2));

export function analyze(trace, goal, ctx) {
  const { N, tot, team: me, members, scores } = trace;
  const T = tot[me], g = goalMask(trace, goal);
  const p = mean(g), target = targetFor(p);
  const qual = (j) => j !== me && (ctx.oppP ? ctx.oppP[j] : 1) >= MIN_OPP;
  const sc = scoreNeeded(T, g, [0.5, 0.8]);
  const cutVals = goal === 'adv' ? trace.cut[trace.podOf[me]] : (() => { const o = new Float32Array(N); for (let s = 0; s < N; s++) { let b = -Infinity; for (let j = 0; j < tot.length; j++) if (j !== me && tot[j][s] > b) b = tot[j][s]; o[s] = b; } return o; })();
  const cs = Float32Array.from(cutVals).sort();
  const cq = (f) => cs[Math.floor((N - 1) * f)];

  // ---- the players that can still move: yours, and the opponents' (only opponents who are themselves in the running)
  const mineAll = members.map((m, a) => ({ ...m, scores: scores[a], own: true, owners: [me] }));
  const theirAll = (trace.others || []).map((o) => ({ ...o, own: false })).filter((o) => o.owners.some(qual));
  const rate = (arr, dir) => arr.map((x) => ({ x, c: crossing(x.scores, g, dir, target) })).filter((r) => r.c && r.c.need !== null && r.c.lift >= 0.03 && r.c.pHit < TRIVIAL).sort((a, b) => b.c.lift - a.c.lift);
  const mineR = rate(mineAll, 1), theirR = rate(theirAll, -1);

  // ---- terms: a single player, or max() of players who compete for slots (two of yours, or two on the same opponent)
  const term = (members) => ({ members, vals: members.length === 1 ? members[0].scores : fmax(members.map((m) => m.scores)), ids: members.map((m) => m.id) });
  const mineTop = mineR.slice(0, 4).map((r) => r.x), theirTop = theirR.slice(0, 5).map((r) => r.x);
  const mineTerms = mineTop.map((x) => term([x]));
  for (let a = 0; a < mineTop.length; a++) for (let b = a + 1; b < mineTop.length; b++) mineTerms.push(term([mineTop[a], mineTop[b]]));
  const theirTerms = theirTop.map((x) => term([x]));
  for (let a = 0; a < theirTop.length; a++) for (let b = a + 1; b < theirTop.length; b++) if (theirTop[a].owners.some((o) => theirTop[b].owners.includes(o))) theirTerms.push(term([theirTop[a], theirTop[b]]));

  const nm = (t) => (t.members.length === 1 ? t.members[0].name : `the better of ${t.members.map((m) => m.name).join(' / ')}`);
  const ownerOf = (t) => { const o = t.members[0].owners.find(qual); return o === undefined ? '' : ` (${ctx.names[o]})`; };
  const have = (t) => { if (t.members.length !== 1 || !ctx.bank) return ''; const b = ctx.bank[t.members[0].id]; return b > 0.05 ? `, has ${r1(b)} so far` : ''; };
  const mask = (vals, dir, need) => { const m = new Uint8Array(N); for (let s = 0; s < N; s++) m[s] = (dir > 0 ? vals[s] >= need : vals[s] <= need) ? 1 : 0; return m; };

  const cands = [];
  const push = (kind, ids, size, vals, dir, text) => {
    const c = crossing(vals, g, dir, target);
    if (!c || c.need === null || c.lift < 0.03) return;
    cands.push({ kind, ids, size, need: c.need, pHit: c.pHit, text: text(c.need), mask: mask(vals, dir, c.need) });
  };
  mineTerms.forEach((t) => push('mine', t.ids, t.members.length, t.vals, 1, (x) => `${nm(t)} ${r1(x)}+ points${have(t)}`));
  theirTerms.forEach((t) => push('their', t.ids, t.members.length, t.vals, -1, (x) => `${nm(t)}${ownerOf(t)} to be held to ${r1(x)} or less`));
  const dText = (a, b, d) => (d > 0.05 ? `${nm(a)} to outscore ${nm(b)} by ${r1(d)}+` : d < -0.05 ? `${nm(a)} to finish no more than ${r1(-d)} behind ${nm(b)}` : `${nm(a)} to outscore ${nm(b)}`);
  mineTerms.slice(0, 5).forEach((a) => theirTerms.slice(0, 5).forEach((b) => push('diff', a.ids.concat(b.ids), a.members.length + b.members.length, diff(a.vals, b.vals), 1, (d) => dText(a, b, d))));

  // opponents in the running: head to head, and how much each needs from the games left
  const opps = [];
  tot.forEach((R, j) => {
    if (!qual(j)) return;
    let ahead = 0, threat = 0, gBeat = 0, nBeat = 0;
    for (let s = 0; s < N; s++) {
      if (T[s] > R[s]) { nBeat++; gBeat += g[s]; } else { ahead++; if (!g[s]) threat++; }
    }
    const pIfBeat = nBeat ? gBeat / nBeat : null;
    opps.push({ idx: j, name: ctx.names[j], pGoal: ctx.oppP ? ctx.oppP[j] : null, cur: ctx.cur[j], liveGap: ctx.cur[j] - ctx.cur[me], toCome: mean(R) - ctx.cur[j], pAhead: ahead / N, threat: threat / N, pIfBeat });
    // beating an opponent outright is a condition only when it is a partial requirement (not just the goal restated)
    if (pIfBeat !== null && pIfBeat <= 0.92 && nBeat >= N * MIN_HIT) {
      const m = new Uint8Array(N); for (let s = 0; s < N; s++) m[s] = T[s] > R[s] ? 1 : 0;
      const gap = ctx.cur[j] - ctx.cur[me];
      cands.push({ kind: 'team', ids: ['team:' + j], size: 3, need: gap, pHit: nBeat / N, mask: m, text: gap > 0.05 ? `your team to outscore ${ctx.names[j]} by ${r1(gap)} from here` : gap < -0.05 ? `your team to stay ahead of ${ctx.names[j]} (you lead by ${r1(-gap)})` : `your team to outscore ${ctx.names[j]}` });
    }
  });
  opps.sort((a, b) => b.threat - a.threat);

  // ---- the path: add whichever condition most raises the chance of the goal
  const path = [], cur = new Uint8Array(N).fill(1), usedIds = new Set();
  let curP = p;
  const stopP = Math.max(STOP_P, Math.min(0.97, p + (1 - p) / 2));
  while (path.length < MAX_STEPS && curP < stopP) {
    let best = null;
    cands.forEach((c, ci) => {
      if (c.used || c.ids.some((id) => usedIds.has(id))) return;
      let hit = 0, win = 0;
      for (let s = 0; s < N; s++) if (cur[s] && c.mask[s]) { hit++; win += g[s]; }
      if (hit < N * MIN_HIT) return;
      const pr = win / hit, score = pr - COMPLEX_COST * (c.size - 1);
      if (!best || score > best.score) best = { ci, p: pr, pHit: hit / N, score };
    });
    if (!best || best.p < curP + 0.02) break;
    const c = cands[best.ci];
    c.used = true; c.ids.forEach((id) => usedIds.add(id));
    for (let s = 0; s < N; s++) cur[s] &= c.mask[s];
    curP = best.p;
    path.push({ kind: c.kind, text: c.text, ids: c.ids, p: best.p, pHit: best.pHit });
  }

  // chance each remaining player clears the bar the caller computed for him on a given team: ctx.bars = { teamIdx: { playerId: bar } }
  const beat = {};
  if (ctx.bars) {
    const arr = new Map();
    mineAll.forEach((m) => arr.set(String(m.id), m.scores));
    (trace.others || []).forEach((o) => { if (!arr.has(String(o.id))) arr.set(String(o.id), o.scores); });
    Object.entries(ctx.bars).forEach(([tj, m]) => Object.entries(m).forEach(([pid, bar]) => {
      const sc = arr.get(String(pid));
      if (!sc) return;
      let c = 0; for (let s = 0; s < N; s++) if (sc[s] > bar) c++;
      beat[tj + '|' + pid] = c / N;
    }));
  }

  const tab = (r, dir) => ({ id: r.x.id, name: r.x.name, pos: r.x.pos, team: r.x.team, owners: r.x.owners, ...r.c, dir });
  return {
    goal, p, target, me: ctx.cur[me], toCome: mean(T) - ctx.cur[me],
    cut: { lo: cq(0.25), med: cq(0.5), hi: cq(0.75) },
    score: { x50: sc[0], x80: sc[1] },
    mine: mineR.slice(0, 6).map((r) => tab(r, 1)), against: theirR.slice(0, 6).map((r) => tab(r, -1)),
    opps, path, beat, nLeft: ctx.nLeft === undefined ? null : ctx.nLeft,
  };
}

export function headline(a, word) {
  const goalWord = word || (a.goal === 'win' ? 'win the pod' : 'advance');
  if (a.nLeft === 0) return `You have nothing left to play (final lineup ${r1(a.me)}); what is left is how the other teams' remaining players do`;
  if (!a.path.length) {
    const sc = a.p >= 0.5 ? a.score.x80 : a.score.x50;
    if (sc && !sc.any) return `A final lineup score of ${r1(sc.x)}+ ${a.p >= 0.5 ? 'makes it 80% safe' : 'puts you at even odds'} (${r1(Math.max(0, sc.x - a.me))} more than you have banked)`;
    return 'No single player or matchup decides it: see what each remaining player has to beat below';
  }
  const last = a.path[a.path.length - 1];
  return `Need ${a.path.map((s) => s.text).join(', and ')} (${Math.round(last.p * 100)}% to ${goalWord} if that happens)`;
}
