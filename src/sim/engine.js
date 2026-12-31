// Best-ball pod simulator engine. Pure JS (no DOM) so it runs in a Web Worker and in Node.
//
// Model, per simulation:
//   1. Availability:  every player (rostered or "context" teammate) is active with prob p.
//   2. Workload shifts: if an uncertain teammate sits, his teammates absorb part of his usage
//      (data.boost); their baseline means were de-biased so the unconditional mean is unchanged.
//   3. Scores: player score = median * exp(sigma(z) * z), a two-piece lognormal (right-skewed,
//      heavier lower tail than a plain lognormal); the width is a generic by-position curve at the player's projection level.
//      z comes from a Gaussian copula whose correlation matrix encodes QB<->pass-catcher stacks,
//      same-game shootout correlation, and backfield / target competition.
//   4. Best ball: each team's lineup is optimised after the fact - standard 1 QB / 2 RB / 3 WR / 1 TE / FLEX,
//      or the Underdog superflex variant 1 QB / 2 RB / 2 WR / 1 TE / FLEX / SUPERFLEX.
//   5. Teams are grouped in pods; the top k of each pod advance (k and pod size vary by contest).
//      A pod with payouts (dollars per finishing place, week 17 finals) is scored in dollars instead: every simulated
//      finish is worth what that place pays, and tied teams split the places they cover.
//      Many pods can be simulated in one run so results across pods share the same simulated NFL week.
//
// Players who already played can be pinned to their actual DK score; the remaining players are
// then drawn from the exact conditional Gaussian given those scores (so a finished game's
// outcome carries through to correlated players in games still to come - e.g. none in Wk15 across
// games, but it matters for same-game pairs mid-game).

import { sigmaRem, posteriorActive } from './liveMath.js';
import { payoutStats } from '../lab/payouts.js';

// Per-team detail (leverage, head-to-head, payout by score) is kept for every team in pods up to this size, and only for your own
// teams in bigger fields, where it would cost far too much time and memory.
export const DETAIL_SIZE = 24;

export const DEFAULT_PARAMS = {
  n: 60000,
  seed: 20261216,
  corrScale: 1.0, // 0 = fully independent players, 1 = calibrated, >1 = stronger stacks
  volScale: 1.0, // scales every player's sigma (outcome volatility)
};

// ---------------------------------------------------------------- math helpers
export function Phi(x) {
  // Abramowitz-Stegun 7.1.26 erf approximation (|err| < 1.5e-7)
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return 0.5 * (1 + s * y);
}

export function meanRatio(sLo, sHi) {
  // E[ exp(sigma(z) z) ] for the two-piece lognormal
  return Math.exp((sLo * sLo) / 2) * Phi(-sLo) + Math.exp((sHi * sHi) / 2) * Phi(sHi);
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormal(rand) {
  let spare = null;
  return function () {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u = 0, v = 0, s = 0;
    do { u = 2 * rand() - 1; v = 2 * rand() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * m;
    return u * m;
  };
}

// ---------------------------------------------------------------- correlation structure
// Pairwise correlation of the latent normal drivers. Checked against 2023-2026 results vs projection (about 2,000 team-games);
// values are rounded, and only changed where the gap held up across seasons.
export function pairCorr(a, b) {
  if (a.id === b.id) return 1;
  const sameTeam = a.team && a.team === b.team;
  const sameGame = a.game && a.game === b.game;
  if (!sameGame) return 0;
  const pa = a.pos, pb = b.pos;
  const key = pa < pb ? pa + pb : pb + pa; // alphabetical: QBRB, QBTE, QBWR, RBTE, RBWR, TEWR, QBQB ...
  if (sameTeam) {
    switch (key) {
      case 'QBQB': return -0.10;
      case 'QBWR': { const d = a.pos === 'WR' ? a.depth : b.depth; return d === 1 ? 0.38 : d === 2 ? 0.33 : d === 3 ? 0.25 : 0.18; }
      case 'QBTE': { const d = a.pos === 'TE' ? a.depth : b.depth; return d === 1 ? 0.26 : 0.12; }
      case 'QBRB': { const d = a.pos === 'RB' ? a.depth : b.depth; return d === 1 ? 0.06 : 0.0; }
      case 'WRWR': return 0;   // pass catchers are only linked through their QB
      case 'TEWR': return 0;
      case 'RBWR': return -0.02;
      case 'RBTE': return -0.02;
      case 'RBRB': return -0.05;
      case 'TETE': return -0.05;
      default: return 0;
    }
  }
  // opponents in the same game (shootout / pace / game-script effects)
  switch (key) {
    case 'QBQB': return 0.17;
    case 'QBWR': return 0.07;
    case 'QBTE': return 0.08;
    case 'QBRB': return 0.02;
    case 'WRWR': return 0.07;
    case 'TEWR': return 0.05;
    case 'TETE': return 0.03;
    case 'RBWR': return 0.0;
    case 'RBTE': return 0.0;
    case 'RBRB': return 0.0;
    default: return 0;
  }
}

export function buildCorr(sp, corrScale) {
  const n = sp.length;
  const R = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    R[i * n + i] = 1;
    for (let j = 0; j < i; j++) {
      const r = Math.max(-0.9, Math.min(0.9, pairCorr(sp[i], sp[j]) * corrScale));
      R[i * n + j] = R[j * n + i] = r;
    }
  }
  return R;
}

// Cholesky of symmetric matrix A (n x n, row-major). Returns lower-triangular L or null if not PD.
export function cholesky(A, n) {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (s <= 1e-10) return null;
        L[i * n + i] = Math.sqrt(s);
      } else {
        L[i * n + j] = s / L[j * n + j];
      }
    }
  }
  return L;
}

// Make a correlation matrix PD by shrinking toward identity if needed.
function robustChol(R, n) {
  let lam = 0;
  for (let it = 0; it < 40; it++) {
    const M = new Float64Array(n * n);
    for (let i = 0; i < n * n; i++) M[i] = (1 - lam) * R[i];
    for (let i = 0; i < n; i++) M[i * n + i] = 1;
    const L = cholesky(M, n);
    if (L) return { L, M, shrink: lam };
    lam += 0.02;
  }
  const M = new Float64Array(n * n); for (let i = 0; i < n; i++) M[i * n + i] = 1;
  return { L: cholesky(M, n), M, shrink: 1 };
}

// Solve L y = b (forward) and L^T x = y (back) for symmetric PD system using cholesky factor.
function cholSolve(L, m, b) {
  const y = new Float64Array(m);
  for (let i = 0; i < m; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * m + k] * y[k]; y[i] = s / L[i * m + i]; }
  const x = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < m; k++) s -= L[k * m + i] * x[k]; x[i] = s / L[i * m + i]; }
  return x;
}

// ---------------------------------------------------------------- model construction
export function buildModel(data, settings = {}) {
  const params = { ...DEFAULT_PARAMS, ...(settings.params || {}) };
  const pOv = settings.pPlay || {};
  const meanOv = settings.mean || {};
  const actual = settings.actual || {};
  // In-game state, {id: {off, r, gs, has, e}}: points scored so far, share of the game left, game-script factor on the
  // remaining workload, whether he has a stat line yet, and share of the game already played.
  const live = settings.live || {};

  // all players (rostered + context), with user overrides applied
  const all = data.players.map((p) => {
    let pp = pOv[p.id] !== undefined ? pOv[p.id] : p.p;
    const lv = live[p.id];
    if (lv) pp = lv.has ? 1 : posteriorActive(pp, lv.e || 0);   // a stat line is proof he is playing
    return { ...p, p: pp, meanEff: meanOv[p.id] !== undefined ? meanOv[p.id] : null };
  });
  const byId = new Map(all.map((p) => [p.id, p]));

  // sim players = rostered
  const sp = all.filter((p) => p.rostered);
  const idx = new Map(sp.map((p, i) => [p.id, i]));
  const n = sp.length;

  // scale / marginal parameters
  const sLo = new Float64Array(n), sHi = new Float64Array(n), med = new Float64Array(n), baseMean = new Float64Array(n);
  const liveOff = new Float64Array(n);   // points already scored by players in a game in progress
  let liveCount = 0;
  for (let i = 0; i < n; i++) {
    const p = sp[i];
    sLo[i] = p.sigLo * params.volScale;
    sHi[i] = p.sigHi * params.volScale;
    // mean override shifts the baseline 1:1 (keeps expected boost the same)
    const shift = p.meanEff !== null ? p.meanEff - p.mean : 0;
    baseMean[i] = Math.max(0, p.baseMean + shift);
    const lv = live[p.id];
    if (lv) {
      // game in progress: simulate only the rest of the game (less time = smaller spread), on top of what he has scored
      liveCount++;
      liveOff[i] = lv.off || 0;
      sLo[i] = sigmaRem(sLo[i], lv.r);
      sHi[i] = sigmaRem(sHi[i], lv.r);
      med[i] = (baseMean[i] * lv.r * (lv.gs === undefined ? 1 : lv.gs)) / meanRatio(sLo[i], sHi[i]);
    } else med[i] = baseMean[i] / meanRatio(sLo[i], sHi[i]);
  }

  // availability + boosts
  const nAll = all.length;
  const allIdx = new Map(all.map((p, i) => [p.id, i]));
  const pUp = new Float64Array(nAll);
  const pDef = new Float64Array(nAll);
  for (let i = 0; i < nAll; i++) { pUp[i] = all[i].p; pDef[i] = all[i].pDefault; }
  // boost lists: only for sources that could have played by default (pDefault > 0)
  const boosts = []; // {src (allIdx), dst (sp idx), pts}
  for (const [sid, tgt] of Object.entries(data.boost)) {
    const s = allIdx.get(sid);
    if (s === undefined || pDef[s] <= 0) continue;
    for (const [did, pts] of Object.entries(tgt)) {
      const d = idx.get(did);
      if (d !== undefined) boosts.push({ src: s, dst: d, pts });
    }
  }
  // what's the maximum relevant sources set (to keep the loop tight)
  const spAll = Int32Array.from(sp.map((p) => allIdx.get(p.id)));

  // pinned (actual) scores
  const pinned = new Float64Array(n).fill(NaN);
  for (const [id, sc] of Object.entries(actual)) {
    const i = idx.get(id);
    if (i !== undefined && sc !== null && sc !== '' && !Number.isNaN(Number(sc))) pinned[i] = Number(sc);
  }

  // copula: correlation, conditioning on pinned players that actually played (score > 0)
  const R = buildCorr(sp, params.corrScale);
  const { L: Lfull, M: Rpd, shrink } = robustChol(R, n);
  const obs = [], free = [];
  for (let i = 0; i < n; i++) (!Number.isNaN(pinned[i]) && pinned[i] > 0 ? obs : free).push(i);
  const nu = free.length;
  let mu = new Float64Array(nu); // conditional mean of free z
  let Lc; // chol of conditional covariance over free
  const zObs = new Float64Array(n);
  for (const i of obs) {
    const x = pinned[i];
    zObs[i] = Math.max(-3.5, Math.min(3.5, x < med[i] ? Math.log(Math.max(x, 0.05) / med[i]) / sLo[i] : Math.log(x / med[i]) / sHi[i]));
  }
  if (obs.length === 0) {
    Lc = new Float64Array(nu * nu);
    for (let a = 0; a < nu; a++) for (let b = 0; b <= a; b++) Lc[a * nu + b] = Lfull[free[a] * n + free[b]];
  } else {
    const no = obs.length;
    const Soo = new Float64Array(no * no);
    for (let a = 0; a < no; a++) for (let b = 0; b < no; b++) Soo[a * no + b] = Rpd[obs[a] * n + obs[b]];
    const Loo = cholesky(Soo, no) || cholesky(Soo.map((v, k) => (k % (no + 1) === 0 ? v + 1e-6 : v)), no);
    const zo = Float64Array.from(obs.map((i) => zObs[i]));
    const w = cholSolve(Loo, no, zo);
    const C = new Float64Array(nu * nu);
    for (let a = 0; a < nu; a++) {
      let s = 0; for (let b = 0; b < no; b++) s += Rpd[free[a] * n + obs[b]] * w[b];
      mu[a] = s;
      for (let c = 0; c <= a; c++) {
        // Schur complement: Suu - Suo Soo^-1 Sou
        const colc = new Float64Array(no); for (let b = 0; b < no; b++) colc[b] = Rpd[free[c] * n + obs[b]];
        const sol = cholSolve(Loo, no, colc);
        let t = 0; for (let b = 0; b < no; b++) t += Rpd[free[a] * n + obs[b]] * sol[b];
        const v = Rpd[free[a] * n + free[c]] - t;
        C[a * nu + c] = C[c * nu + a] = v;
      }
    }
    for (let a = 0; a < nu; a++) C[a * nu + a] += 1e-8;
    Lc = cholesky(C, nu) || (() => { for (let a = 0; a < nu; a++) C[a * nu + a] += 1e-4; return cholesky(C, nu); })();
  }

  // sparse (CSR) form of the sampler: players in different games are independent, so most entries are 0
  const rp = new Int32Array(nu + 1);
  const ciArr = [], cvArr = [];
  for (let a = 0; a < nu; a++) {
    for (let b = 0; b <= a; b++) { const v = Lc[a * nu + b]; if (Math.abs(v) > 1e-12) { ciArr.push(free[b]); cvArr.push(v); } }
    rp[a + 1] = ciArr.length;
  }
  const csr = { rp, ci: Int32Array.from(ciArr), cv: Float64Array.from(cvArr) };

  // pods -> flat team list (a team lives in exactly one pod)
  const teams = [];
  const pods = [];
  (data.pods || []).forEach((pd, pi) => {
    const teamIdx = [];
    pd.teams.forEach((t, ti) => {
      const members = [];
      const seen = new Set();
      t.players.forEach((q) => { const i = idx.get(q.id); if (i !== undefined && !seen.has(i)) { seen.add(i); members.push(i); } });
      const grp = { QB: [], RB: [], WR: [], TE: [] };
      members.forEach((i) => { (grp[sp[i].pos] || grp.WR).push(i); });
      teams.push({ name: t.name, mine: !!t.mine, isMe: !!t.isMe, group: t.group === undefined ? -1 : t.group, pod: pi, podPos: ti, members, grp, sf: t.lineup === 'sf' });
      teamIdx.push(teams.length - 1);
    });
    // what each finishing place is worth: dollars, or (no payout list) 1 for an advancing place
    const money = Array.isArray(pd.payouts);
    const value = Float64Array.from(teamIdx, (_, r) => (money ? pd.payouts[r] || 0 : r < pd.k ? 1 : 0));
    const cumValue = new Float64Array(teamIdx.length + 1);
    value.forEach((v, r) => { cumValue[r + 1] = cumValue[r] + v; });
    pods.push({ id: pd.id, k: pd.k, teamIdx, money, value, cumValue });
  });

  return { data, params, sp, idx, n, sLo, sHi, med, baseMean, liveOff, liveCount, all, allIdx, pUp, boosts, spAll, pinned, free, nu, mu, Lc, csr, shrink, teams, pods, obsCount: obs.length };
}

// ---------------------------------------------------------------- simulation
// scratch state for the lineup optimiser (module level so the hot loop allocates nothing)
let _a1v = -1, _a1i = -1, _a2v = -1, _a2i = -1;
function _cand(i, v) {
  if (v > _a1v) { _a2v = _a1v; _a2i = _a1i; _a1v = v; _a1i = i; } else if (v > _a2v) { _a2v = v; _a2i = i; }
}

// Generator so callers can yield to the UI between chunks; the final value is the summary.
export function* runGen(model) {
  const { params, sp, n, sLo, sHi, med, baseMean, liveOff, all, pUp, boosts, spAll, pinned, free, nu, mu, csr, teams, pods } = model;
  const N = params.n;
  const light = !!params.light;
  const nT = teams.length;
  const rand = mulberry32(params.seed);
  const normal = makeNormal(rand);

  const sum = new Float64Array(nT), sum2 = new Float64Array(nT);
  const totals = light ? null : Array.from({ length: nT }, () => new Float32Array(N));
  const rankCnt = teams.map((t) => new Float64Array(pods[t.pod].teamIdx.length));
  const advCnt = new Float64Array(nT);
  const adv = new Uint8Array(nT);
  const pay = new Float64Array(nT);   // this week's payout (or 1/0 for advanced) per team
  const detail = teams.map((t) => !light && (pods[t.pod].teamIdx.length <= DETAIL_SIZE || t.mine || t.isMe));
  const detIdx = []; detail.forEach((d, t) => { if (d) detIdx.push(t); });
  const payS = detail.map((d) => (d ? new Float32Array(N) : null));
  const h2h = light ? null : teams.map((t, i) => (detail[i] ? new Float64Array(pods[t.pod].teamIdx.length) : null));
  const cutS = light ? null : pods.map(() => new Float32Array(N));
  // trace (params.trace): keep, for every simulated week, each team's total, the advance cut of its pod, and the scores of the
  // flagged team's players, so conditional questions ("if he scores 17+, how often do I advance?") can be answered afterwards
  const trI = params.trace ? teams.findIndex((t) => t.isMe) : -1;
  const tracing = trI >= 0;
  const trTot = tracing ? teams.map(() => new Float32Array(N)) : null;
  const trCut = tracing ? pods.map(() => new Float32Array(N)) : null;
  const trMem = tracing ? teams[trI].members : null;
  const trSc = tracing ? trMem.map(() => new Float32Array(N)) : null;
  // players not on the flagged team that can still move (not pinned to a final score), with the teams in the pod that hold them
  const trOth = [];
  if (tracing) {
    const mineSet = new Set(trMem), owners = new Map();
    teams.forEach((t, ti) => t.members.forEach((i) => { if (!owners.has(i)) owners.set(i, []); owners.get(i).push(ti); }));
    owners.forEach((own, i) => { if (!mineSet.has(i) && Number.isNaN(pinned[i])) trOth.push({ i, owners: own, scores: new Float32Array(N) }); });
  }

  // "my teams" bookkeeping: how many of my teams advance in a given simulated week
  const mineList = [];
  teams.forEach((t, i) => { if (t.mine) mineList.push(i); });
  const nGroups = Math.max(-1, ...teams.map((t) => t.group)) + 1;
  const groupMine = Array.from({ length: nGroups }, () => []);
  mineList.forEach((i) => { if (teams[i].group >= 0) groupMine[teams[i].group].push(i); });
  const advHist = new Float64Array(mineList.length + 1);
  const groupHist = groupMine.map((l) => new Float64Array(l.length + 1));
  const pfPay = new Float32Array(N), groupPay = groupMine.map(() => new Float32Array(N));   // my total payout each week, overall and by contest
  const pfWon = params.samples ? new Uint8Array(N) : null;   // params.samples: hand back each week's total payout and whether anything was won
  let pfWin = 0; const groupWin = new Float64Array(nGroups);   // weeks in which at least one of my teams finished 1st

  // full-detail accumulators
  const startCnt = light ? null : teams.map((t) => new Float64Array(t.members.length));
  const sumContrib = light ? null : teams.map((t) => new Float64Array(t.members.length));
  const sumScore = new Float64Array(n);
  const playCnt = new Float64Array(n);
  const binCnt = light ? null : new Float64Array(n * 4);
  const binTop2 = detail.map((d) => (d ? new Float64Array(n * 4) : null));   // payout (or advances) by player outcome
  const binScore = detail.map((d) => (d ? new Float64Array(n * 4) : null));
  const ZC = 0.4307; // tercile cutoff
  // portfolio leverage (both modes, cheap): for each player and outcome bin, how often it happened and the total number of
  // my teams that advanced (or the dollars they won) in those weeks -> expected value given the player sat / busted / middled / boomed
  const pbCnt = new Float64Array(n * 4), pbAdv = new Float64Array(n * 4);

  const z = new Float64Array(n);
  const eps = new Float64Array(n);   // one draw per player, pinned or not, so linked runs (lab/link.js) stay in step
  const sc = new Float64Array(n);
  const bin = new Int8Array(n);
  const up = new Uint8Array(all.length);
  const addv = new Float64Array(n);
  const tot = new Float64Array(nT);
  const inLine = light ? null : teams.map((t) => new Uint8Array(t.members.length));
  const slotOf = light ? null : teams.map((t) => { const a = new Int32Array(n).fill(-1); t.members.forEach((i, k) => { a[i] = k; }); return a; });
  const maxPod = Math.max(1, ...pods.map((p) => p.teamIdx.length));
  const order = new Int32Array(maxPod);
  const won = new Uint8Array(nT);
  const sortBuf = pods.map((p) => (p.teamIdx.length > DETAIL_SIZE ? new Float64Array(p.teamIdx.length) : null));
  const chunk = Math.max(250, Math.floor(N / 40));

  function topK(list, k, out) {
    let m = 0;
    for (let a = 0; a < list.length; a++) {
      const i = list[a];
      const v = sc[i];
      let p = m < k ? m : k - 1;
      if (m >= k && v <= sc[out[k - 1]]) continue;
      if (m < k) m++;
      while (p > 0 && sc[out[p - 1]] < v) { out[p] = out[p - 1]; p--; }
      out[p] = i;
    }
    return m;
  }
  const oQB = new Int32Array(2), oRB = new Int32Array(4), oWR = new Int32Array(4), oTE = new Int32Array(3);

  // best-ball lineup for team t; marks starters into il when mark is set. Returns the lineup total.
  function lineup(t, il, so) {
    const tm = teams[t], g = tm.grp, sf = tm.sf;
    const nq = topK(g.QB, sf ? 2 : 1, oQB), nr = topK(g.RB, sf ? 4 : 3, oRB), nw = topK(g.WR, 4, oWR), nt = topK(g.TE, sf ? 3 : 2, oTE);
    const wReq = sf ? 2 : 3;
    let s = 0;
    if (nq > 0) { s += sc[oQB[0]]; if (il) il[so[oQB[0]]] = 1; }
    for (let a = 0; a < nr && a < 2; a++) { s += sc[oRB[a]]; if (il) il[so[oRB[a]]] = 1; }
    for (let a = 0; a < nw && a < wReq; a++) { s += sc[oWR[a]]; if (il) il[so[oWR[a]]] = 1; }
    if (nt > 0) { s += sc[oTE[0]]; if (il) il[so[oTE[0]]] = 1; }
    // FLEX (and SUPERFLEX) come from what is left after the position minimums
    _a1v = -1; _a1i = -1; _a2v = -1; _a2i = -1;
    for (let a = 2; a < nr; a++) _cand(oRB[a], sc[oRB[a]]);
    for (let a = wReq; a < nw; a++) _cand(oWR[a], sc[oWR[a]]);
    for (let a = 1; a < nt; a++) _cand(oTE[a], sc[oTE[a]]);
    if (_a1i >= 0) { s += _a1v; if (il) il[so[_a1i]] = 1; }
    if (sf) {
      // SUPERFLEX: best of the next non-QB leftover or the backup QB
      const q = nq > 1 ? sc[oQB[1]] : -1;
      if (q > _a2v) { s += q; if (il) il[so[oQB[1]]] = 1; } else if (_a2i >= 0) { s += _a2v; if (il) il[so[_a2i]] = 1; }
    }
    return s;
  }

  for (let s = 0; s < N; s++) {
    // availability
    for (let i = 0; i < all.length; i++) up[i] = rand() < pUp[i] ? 1 : 0;
    addv.fill(0);
    for (let b = 0; b < boosts.length; b++) {
      const bo = boosts[b];
      if (!up[bo.src]) addv[bo.dst] += bo.pts;
    }
    // latent z
    for (let i = 0; i < n; i++) eps[i] = normal();
    for (let a = 0; a < nu; a++) {
      let v = mu[a];
      for (let k = csr.rp[a], e = csr.rp[a + 1]; k < e; k++) v += csr.cv[k] * eps[csr.ci[k]];
      z[free[a]] = v;
    }
    // scores
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(pinned[i])) { sc[i] = pinned[i]; bin[i] = pinned[i] > 0 ? 2 : 0; continue; }
      if (!up[spAll[i]]) { sc[i] = liveOff[i]; bin[i] = 0; continue; }
      const zi = z[i];
      let x = med[i] * Math.exp((zi < 0 ? sLo[i] : sHi[i]) * zi);
      if (addv[i] !== 0 && baseMean[i] > 0) x *= 1 + addv[i] / baseMean[i];
      sc[i] = x + liveOff[i];
      bin[i] = zi < -ZC ? 1 : zi > ZC ? 3 : 2;
    }
    if (tracing) { for (let a = 0; a < trMem.length; a++) trSc[a][s] = sc[trMem[a]]; for (let a = 0; a < trOth.length; a++) trOth[a].scores[s] = sc[trOth[a].i]; }
    // lineups
    for (let t = 0; t < nT; t++) {
      let v;
      if (light) v = lineup(t, null, null);
      else {
        const il = inLine[t]; il.fill(0);
        v = lineup(t, il, slotOf[t]);
        const mem = teams[t].members, sS = startCnt[t], sC = sumContrib[t];
        for (let a = 0; a < mem.length; a++) if (il[a]) { sS[a]++; sC[a] += sc[mem[a]]; }
        totals[t][s] = v;
      }
      tot[t] = v; sum[t] += v; sum2[t] += v * v;
      if (tracing) trTot[t][s] = v;
    }
    // rank inside each pod
    for (let p = 0; p < pods.length; p++) {
      const ts = pods[p].teamIdx, m = ts.length, k = Math.min(pods[p].k, m);
      const { money, value, cumValue } = pods[p];
      if (sortBuf[p]) {
        // big field: sort the totals once, then look each team's place up
        const so = sortBuf[p];
        for (let a = 0; a < m; a++) so[a] = tot[ts[a]];
        so.sort();
        const cutV = so[m - k];
        if (!light) cutS[p][s] = cutV;
        if (tracing) trCut[p][s] = cutV;
        for (let a = 0; a < m; a++) {
          const t = ts[a], v = tot[t];
          let lo = 0, hi = m; while (lo < hi) { const c = (lo + hi) >> 1; if (so[c] < v) lo = c + 1; else hi = c; }
          let up1 = lo + 1; while (up1 < m && so[up1] === v) up1++;
          const r0 = m - up1, g = up1 - lo;   // places r0 .. r0+g-1 are shared by g teams level on points
          for (let r = r0; r < r0 + g; r++) rankCnt[t][r] += 1 / g;
          adv[t] = r0 < k ? 1 : 0; advCnt[t] += adv[t]; won[t] = r0 === 0 ? 1 : 0;
          pay[t] = money ? (g === 1 ? value[r0] : (cumValue[r0 + g] - cumValue[r0]) / g) : adv[t];
        }
      } else {
      for (let a = 0; a < m; a++) order[a] = a;
      for (let a = 1; a < m; a++) { const v = order[a]; let b = a - 1; while (b >= 0 && tot[ts[order[b]]] < tot[ts[v]]) { order[b + 1] = order[b]; b--; } order[b + 1] = v; }
      if (!light) cutS[p][s] = tot[ts[order[k - 1]]];
      if (tracing) trCut[p][s] = tot[ts[order[k - 1]]];
      for (let r = 0; r < m; r++) {
        const t = ts[order[r]];
        if (r < k) { adv[t] = 1; advCnt[t]++; } else adv[t] = 0;
      }
      for (let r = 0; r < m;) {
        let e = r + 1; const v = tot[ts[order[r]]];
        while (e < m && tot[ts[order[e]]] === v) e++;
        const g = e - r, each = money ? (cumValue[e] - cumValue[r]) / g : 0;
        for (let a = r; a < e; a++) {
          const t = ts[order[a]];
          for (let q = r; q < e; q++) rankCnt[t][q] += 1 / g;   // level on points: each place is shared
          pay[t] = money ? each : adv[t]; won[t] = r === 0 ? 1 : 0;
        }
        r = e;
      }
      }
      if (!light) {
        for (let a = 0; a < m; a++) { const ta = ts[a]; if (!detail[ta]) continue; for (let b = 0; b < m; b++) if (a !== b && tot[ta] > tot[ts[b]]) h2h[ta][b]++; }
      }
    }
    // my portfolio: how many advance this week, and what my teams are worth together
    let c = 0, val = 0, w1 = 0;
    for (let a = 0; a < mineList.length; a++) { const t = mineList[a]; c += adv[t]; val += pay[t]; w1 |= won[t]; }
    advHist[c]++; pfPay[s] = val; pfWin += w1; if (pfWon) pfWon[s] = w1;
    if (mineList.length) for (let i = 0; i < n; i++) { const k = i * 4 + bin[i]; pbCnt[k]++; pbAdv[k] += val; }
    for (let g = 0; g < nGroups; g++) { let cg = 0, vg = 0, wg = 0; const l = groupMine[g]; for (let a = 0; a < l.length; a++) { cg += adv[l[a]]; vg += pay[l[a]]; wg |= won[l[a]]; } groupHist[g][cg]++; groupPay[g][s] = vg; groupWin[g] += wg; }
    // player stats + leverage (full mode only)
    if (!light) {
      for (let i = 0; i < n; i++) {
        sumScore[i] += sc[i];
        if (sc[i] > 0) playCnt[i]++;
        const k = i * 4 + bin[i];
        binCnt[k]++;
        for (let a = 0; a < detIdx.length; a++) binScore[detIdx[a]][k] += tot[detIdx[a]];
      }
      for (let a = 0; a < detIdx.length; a++) { const t = detIdx[a], v = pay[t]; payS[t][s] = v; if (v) { const A = binTop2[t]; for (let i = 0; i < n; i++) A[i * 4 + bin[i]] += v; } }
    }
    if ((s + 1) % chunk === 0) yield (s + 1) / N;
  }

  return summarize(model, { N, light, sum, sum2, totals, cutS, rankCnt, advCnt, h2h, startCnt, sumContrib, sumScore, playCnt, binCnt, binTop2, binScore, advHist, groupHist, mineList, groupMine, pbCnt, pbAdv, payS, pfPay, groupPay, pfWin, pfWon, groupWin, trace: tracing ? { N, team: trI, tot: trTot, cut: trCut, scores: trSc, members: trMem.map((i) => ({ id: sp[i].id, name: sp[i].name, pos: sp[i].pos, team: sp[i].team })), podOf: teams.map((t) => t.pod), names: teams.map((t) => t.name), others: trOth.map((o) => ({ id: sp[o.i].id, name: sp[o.i].name, pos: sp[o.i].pos, team: sp[o.i].team, owners: o.owners, scores: o.scores })) } : null });
}

export function runSim(model, onProgress) {
  const g = runGen(model);
  for (;;) { const r = g.next(); if (r.done) return r.value; if (onProgress) onProgress(r.value); }
}

// ---------------------------------------------------------------- summaries
function quantile(sortedArr, q) {
  const pos = (sortedArr.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
}

// distribution of the number of successes for independent Bernoulli(p_i)
export function poissonBinomial(ps) {
  let d = [1];
  for (const p of ps) {
    const nd = new Array(d.length + 1).fill(0);
    for (let k = 0; k < d.length; k++) { nd[k] += d[k] * (1 - p); nd[k + 1] += d[k] * p; }
    d = nd;
  }
  return d;
}

function summarize(model, acc) {
  const { N, light, sum, sum2, totals, cutS, rankCnt, advCnt, h2h, startCnt, sumContrib, sumScore, playCnt, binCnt, binTop2, binScore, advHist, groupHist, mineList, groupMine, pbCnt, pbAdv, payS, pfPay, groupPay, pfWin, pfWon, groupWin, trace } = acc;
  const { teams, pods, sp, n } = model;
  const nT = teams.length;

  // portfolio-level numbers (my teams)
  const pAdvT = (t) => advCnt[t] / N;
  const baseT = (t) => Math.min(1, pods[teams[t].pod].k / pods[teams[t].pod].teamIdx.length);
  const anyMoney = pods.some((p) => p.money);
  // what a team is worth on average: dollars (each place's payout x how often it finishes there), or its chance to advance
  const evT = (t) => { const pd = pods[teams[t].pod]; if (!pd.money) return pAdvT(t); let s = 0; const rc = rankCnt[t]; for (let r = 0; r < rc.length; r++) s += rc[r] * pd.value[r]; return s / N; };
  const evBaseT = (t) => { const pd = pods[teams[t].pod]; return pd.cumValue[pd.teamIdx.length] / pd.teamIdx.length; };   // an equal share of the prizes
  const portfolio = {
    nTeams: mineList.length, money: anyMoney,
    ev: mineList.reduce((s, t) => s + evT(t), 0), evBase: mineList.reduce((s, t) => s + evBaseT(t), 0), pay: anyMoney ? payoutStats(pfPay) : null, pWinAny: pfWin / N,
    exp: mineList.reduce((s, t) => s + pAdvT(t), 0),
    baseline: mineList.reduce((s, t) => s + baseT(t), 0),
    hist: Array.from(advHist, (v) => v / N),
    indep: poissonBinomial(mineList.map(pAdvT)),
    baseDist: poissonBinomial(mineList.map(baseT)),
    lev: sp.flatMap((p, i) => {
      if (p.linkOnly) return [];   // only on the other site's teams
      const cnt = [0, 1, 2, 3].map((b) => pbCnt[i * 4 + b]);
      return { id: p.id, name: p.name, pos: p.pos, team: p.team, cnt: cnt.map((c) => c / N), adv: cnt.map((c, b) => (c >= 30 ? pbAdv[i * 4 + b] / c : null)) };
    }),
    groups: groupMine.map((l, g) => ({
      group: g, nTeams: l.length,
      ev: l.reduce((s, t) => s + evT(t), 0), evBase: l.reduce((s, t) => s + evBaseT(t), 0), pay: anyMoney ? payoutStats(groupPay[g]) : null, pWinAny: groupWin[g] / N,
      exp: l.reduce((s, t) => s + pAdvT(t), 0), baseline: l.reduce((s, t) => s + baseT(t), 0),
      hist: Array.from(groupHist[g], (v) => v / N),
      indep: poissonBinomial(l.map(pAdvT)),
    })),
  };

  const mk = (t) => {
    const tm = teams[t];
    const mean = sum[t] / N, sd = Math.sqrt(Math.max(0, sum2[t] / N - mean * mean));
    const pd = pods[tm.pod], m = pd.teamIdx.length, rc = rankCnt[t];
    // payouts never rise with the finishing place, so the q-th best payout sits at the q-th best finish
    const payQ = (q) => { let c = 0; for (let r = 0; r < m; r++) { c += rc[r] / N; if (c >= q - 1e-12) return pd.value[r]; } return pd.value[m - 1]; };
    const avgPay = evBaseT(t);
    const dist = [];
    if (pd.money && (!light || tm.mine)) for (let r = 0; r < m; r++) { const last = dist[dist.length - 1], v = pd.value[r]; if (last && last.pay === v) { last.to = r + 1; last.p += rc[r] / N; } else dist.push({ from: r + 1, to: r + 1, pay: v, p: rc[r] / N }); }
    let pBeat = 0; for (let r = 0; r < m; r++) if (pd.value[r] > avgPay) pBeat += rc[r] / N;
    return {
      money: pd.money, ev: evT(t), evBase: avgPay, medPay: payQ(0.5), hiPay: payQ(0.1), loPay: payQ(0.9), pBeat, payDist: dist.length ? dist : null,
      name: tm.name, isMe: tm.isMe, mine: tm.mine, pod: tm.pod, group: tm.group, podSize: pd.teamIdx.length, k: pd.k,
      pAdv: pAdvT(t), pWin: rankCnt[t][0] / N, baseline: baseT(t),
      rankDist: m <= DETAIL_SIZE || (!light && (tm.mine || tm.isMe)) ? Array.from(rc, (v) => v / N) : null,   // left out for the rest of a big field
      expRank: Array.from(rankCnt[t]).reduce((s, v, r) => s + v * (r + 1), 0) / N,
      mean, sd,
    };
  };
  if (light) return { N, light: true, shrink: model.shrink, liveCount: model.liveCount, teams: teams.map((_, t) => mk(t)), portfolio, trace, samples: pfWon ? { pay: pfPay, win: pfWon } : null };

  // shared histogram bins
  let lo = Infinity, hi = -Infinity;
  const sortedTotals = totals.map((a) => Float32Array.from(a).sort());
  for (const a of sortedTotals) { lo = Math.min(lo, quantile(a, 0.002)); hi = Math.max(hi, quantile(a, 0.997)); }
  lo = Math.floor(lo / 5) * 5; hi = Math.ceil(hi / 5) * 5;
  const step = 5;
  const nb = Math.max(1, Math.round((hi - lo) / step));
  const edges = Array.from({ length: nb + 1 }, (_, i) => lo + i * step);
  const th = model.params.thresholds || [];

  const outTeams = teams.map((tm, ti) => {
    const arr = totals[ti];
    const cut = cutS[tm.pod];
    const hist = new Float64Array(nb);
    const adv = new Float64Array(nb);
    const ps = payS[ti], evB = new Float64Array(nb), byBin = ps ? Array.from({ length: nb }, () => []) : null;
    for (let s = 0; s < N; s++) {
      const v = arr[s];
      let b = Math.floor((v - lo) / step);
      if (b < 0) b = 0; if (b >= nb) b = nb - 1;
      hist[b]++;
      if (ps) { evB[b] += ps[s]; byBin[b].push(ps[s]); }
      if (v >= cut[s]) adv[b]++; // advances iff at least as good as the k-th best total in the pod
    }
    const st = sortedTotals[ti];
    const q = [0.05, 0.25, 0.5, 0.75, 0.95].map((p) => quantile(st, p));
    const pAbove = th.map((x) => { let a = 0, b = st.length; while (a < b) { const m = (a + b) >> 1; if (st[m] < x) a = m + 1; else b = m; } return 1 - a / st.length; });
    const members = tm.members.map((i, a) => {
      const p = sp[i];
      return { id: p.id, name: p.name, pos: p.pos, team: p.team, startPct: startCnt[ti][a] / N, avgContrib: sumContrib[ti][a] / N, avgScore: sumScore[i] / N, playPct: playCnt[i] / N };
    });
    return {
      ...mk(ti), q, q10: quantile(st, 0.10), q90: quantile(st, 0.90), pAbove, hist: Array.from(hist, (v) => v / N),
      advByScore: Array.from(adv, (v, b) => (hist[b] > Math.max(40, N * 0.0006) ? v / hist[b] : null)), members,
      // average and median payout when the team's own score lands in each bin
      payByScore: ps ? Array.from(evB, (v, b) => (hist[b] > Math.max(40, N * 0.0006) ? v / hist[b] : null)) : null,
      medByScore: ps ? byBin.map((l, b) => (hist[b] > Math.max(40, N * 0.0006) ? l.sort((x, y) => x - y)[(l.length - 1) >> 1] : null)) : null,
    };
  });

  const lev = teams.map((t, ti) => {
    if (!binTop2[ti]) return null;
    const base = evT(ti);
    return sp.map((p, i) => {
      const cnt = [0, 1, 2, 3].map((b) => binCnt[i * 4 + b]);
      const p2 = [0, 1, 2, 3].map((b) => (cnt[b] >= 30 ? binTop2[ti][i * 4 + b] / cnt[b] : null));
      const ms = [0, 1, 2, 3].map((b) => (cnt[b] >= 30 ? binScore[ti][i * 4 + b] / cnt[b] : null));
      return { id: p.id, name: p.name, pos: p.pos, team: p.team, cnt: cnt.map((c) => c / N), p2, base, ms };
    });
  });

  // single-pod views: h2h as a matrix over the pod's teams, and the k-th place (cutoff) distribution
  const podOut = pods.map((pd, p) => {
    const cs = Float32Array.from(cutS[p]).sort();
    return {
      teamIdx: pd.teamIdx, k: pd.k,
      h2h: pd.teamIdx.map((ta) => (h2h[ta] ? Array.from(h2h[ta], (v) => v / N) : null)),
      bar: { mean: cs.reduce((s, v) => s + v, 0) / N, q: [0.05, 0.25, 0.5, 0.75, 0.95].map((x) => quantile(cs, x)) },
    };
  });

  return { N, light: false, shrink: model.shrink, pinnedCount: model.obsCount, liveCount: model.liveCount, edges, teams: outTeams, pods: podOut, portfolio, leverage: lev,
    h2h: podOut[0] ? podOut[0].h2h : [], bar: podOut[0] ? podOut[0].bar : null };
}

// convenience for Node tests
export function simulate(data, settings, onProgress) {
  return runSim(buildModel(data, settings), onProgress);
}
