// Tests for the "what you need" analysis: a hand-built world where the answers are known, then the real engine's trace.
import assert from 'node:assert/strict';
import { analyze, goalMask, headline } from '../src/sim/needs.js';
import { buildModel, runSim } from '../src/sim/engine.js';
import { importCsvText } from '../src/lab/importCsv.js';
import { buildPodsData, engineSettings } from '../src/lab/labData.js';
import fs from 'node:fs';

// ---- synthetic world 1: me = A + 10 (B fixed); the one rival = 20 +- 1. I win iff A + 10 >= R.
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
{
  const N = 20000, rnd = rng(7);
  const A = new Float32Array(N), B = new Float32Array(N).fill(10), R = new Float32Array(N), W = new Float32Array(N);
  const me = new Float32Array(N), cut = new Float32Array(N);
  for (let s = 0; s < N; s++) { A[s] = rnd() * 20; R[s] = 20 + (rnd() - 0.5) * 2; W[s] = 5 + rnd() * 3; me[s] = A[s] + 10; cut[s] = R[s]; }
  const trace = { N, team: 0, tot: [me, R], cut: [cut], podOf: [0, 0], scores: [A, B, W], others: [],
    members: [{ id: 'A', name: 'Gibbs', pos: 'RB', team: 'DET' }, { id: 'B', name: 'Fixed', pos: 'WR', team: 'X' }, { id: 'W', name: 'Noise', pos: 'TE', team: 'Y' }] };
  const a = analyze(trace, 'adv', { cur: [100, 103], names: ['me', 'Rival'], oppP: [0.5, 0.5] });
  assert.ok(Math.abs(a.p - 0.5) < 0.03, 'about even: ' + a.p);
  assert.ok(Math.abs(a.score.x50.x - 20) < 0.8, 'score needed ~ the rival score: ' + a.score.x50.x);
  const g = a.mine.find((x) => x.name === 'Gibbs');
  assert.ok(g && Math.abs(g.need - 10) < 0.8, 'Gibbs needs ~10 (10 + 10 = rival 20): ' + (g && g.need));
  assert.ok(g.pAtNeed >= 0.5 && g.pBelow < 0.15, `at/below need: ${g.pAtNeed} / ${g.pBelow}`);
  assert.ok(!a.mine.some((x) => x.name === 'Fixed'), 'a player with nothing left to play is not listed');
  assert.equal(a.opps.length, 1); assert.ok(Math.abs(a.opps[0].liveGap - 3) < 1e-9, 'rival leads by 3 on banked points');
  assert.ok(!a.path.some((s) => s.kind === 'team'), 'beating the only rival just restates the goal, so it is not a condition');
  assert.ok(a.path.length >= 1 && /^Gibbs \d+\.\d\+ points/.test(a.path[0].text), a.path[0] && a.path[0].text);
  assert.ok(a.path[a.path.length - 1].p > 0.8, 'path reaches a likely outcome');
  assert.deepEqual(Array.from(goalMask(trace, 'win').slice(0, 200)), Array.from(goalMask(trace, 'adv').slice(0, 200)), 'win == advance when one team advances');
  console.log('synthetic 1 ok:', headline(a));
}

// ---- synthetic world 2: three opponents. R1 (in the running) = 14 + K, K one of its players (0..12). R2 (only 10% to advance) = 12 + Z.
//      Top-1 pod: I win iff A + 10 > 14 + K and > R2, with A, A2 mine (A2 competes with A for a slot), K and Z theirs.
{
  const N = 30000, rnd = rng(99);
  const A = new Float32Array(N), A2 = new Float32Array(N), K = new Float32Array(N), Z = new Float32Array(N);
  const me = new Float32Array(N), R1 = new Float32Array(N), R2 = new Float32Array(N), cut = new Float32Array(N);
  for (let s = 0; s < N; s++) {
    A[s] = rnd() * 20; A2[s] = rnd() * 6; K[s] = rnd() * 12; Z[s] = rnd() * 8;
    me[s] = Math.max(A[s], A2[s]) + 10; R1[s] = 14 + K[s]; R2[s] = 8 + Z[s];
    cut[s] = Math.max(R1[s], R2[s]);
  }
  const trace = { N, team: 0, tot: [me, R1, R2], cut: [cut], podOf: [0, 0, 0], scores: [A, A2],
    members: [{ id: 'A', name: 'Gibbs', pos: 'RB', team: 'DET' }, { id: 'A2', name: 'Pacheco', pos: 'RB', team: 'KC' }],
    others: [{ id: 'K', name: 'Walker', pos: 'RB', team: 'SEA', owners: [1], scores: K }, { id: 'Z', name: 'Zonk', pos: 'WR', team: 'ZZ', owners: [2], scores: Z }] };
  const a = analyze(trace, 'adv', { cur: [50, 50, 50], names: ['me', 'Alpha', 'Beta'], oppP: [0.6, 0.45, 0.1], bank: {} });
  assert.deepEqual(a.opps.map((o) => o.name), ['Alpha'], 'only the opponent at 25%+ is compared');
  assert.ok(!a.against.some((x) => x.name === 'Zonk'), 'the long-shot opponent\'s player is not listed');
  assert.ok(a.against.some((x) => x.name === 'Walker' && x.dir === -1 && x.need < 12), 'Walker is a root-against with a cap');
  assert.ok(a.path.some((s) => s.kind === 'diff' && /Gibbs to outscore Walker by [34]\.\d\+/.test(s.text)), 'head-to-head matchup found: ' + JSON.stringify(a.path.map((s) => s.text)));
  assert.ok(!a.path.some((s) => /Zonk/.test(s.text)), 'never mentions the long shot');
  console.log('synthetic 2 ok:', headline(a));
  // max(): two of my players compete for one slot, so the better of them is what matters
  const t2 = { ...trace, scores: [A, A2], others: [] };
  const b = analyze(t2, 'adv', { cur: [50, 50, 50], names: ['me', 'Alpha', 'Beta'], oppP: [0.6, 0.45, 0.1] });
  assert.ok(b.path.length && b.mine.length, 'works without opponent players');
  // negative margin reads naturally
  const R = new Float32Array(N), M = new Float32Array(N), K2 = new Float32Array(N), cut2 = new Float32Array(N);
  for (let s = 0; s < N; s++) { M[s] = rnd() * 20; K2[s] = rnd() * 20; R[s] = 25 + K2[s]; cut2[s] = R[s]; }
  const meT = new Float32Array(N); for (let s = 0; s < N; s++) meT[s] = 30 + M[s];
  const c = analyze({ N, team: 0, tot: [meT, R], cut: [cut2], podOf: [0, 0], scores: [M], members: [{ id: 'M', name: 'Mine', pos: 'WR', team: 'a' }], others: [{ id: 'K', name: 'Theirs', pos: 'WR', team: 'b', owners: [1], scores: K2 }] }, 'adv', { cur: [0, 0], names: ['me', 'Opp'], oppP: [0.5, 0.5] });
  assert.ok(c.path.some((s) => /Mine to finish no more than \d+\.\d behind Theirs/.test(s.text)), 'a margin that can be negative: ' + JSON.stringify(c.path.map((s) => s.text)));
  console.log('synthetic 3 ok:', headline(c));
}

// ---- synthetic world 4: already likely (~70%). Rows must be real requirements, not "needs 0.0+" noise, and the bar is "safe", not "coin flip".
{
  const N = 20000, rnd = rng(31);
  const A = new Float32Array(N), L = new Float32Array(N), R = new Float32Array(N), me = new Float32Array(N), cut = new Float32Array(N);
  for (let s = 0; s < N; s++) { A[s] = rnd() * 20; L[s] = 3 + rnd() * 0.2; R[s] = 16 + (rnd() - 0.5) * 2; me[s] = A[s] + 10; cut[s] = R[s]; }
  const trace = { N, team: 0, tot: [me, R], cut: [cut], podOf: [0, 0], scores: [A, L], others: [],
    members: [{ id: 'A', name: 'Gibbs', pos: 'RB', team: 'DET' }, { id: 'L', name: 'Spare', pos: 'WR', team: 'X' }] };
  const a = analyze(trace, 'adv', { cur: [10, 10], names: ['me', 'Rival'], oppP: [0.7, 0.3] });
  assert.ok(a.p > 0.6 && a.p < 0.8, 'about 70%: ' + a.p);
  assert.ok(a.target > 0.8 && a.target <= 0.9, 'bar rises when already likely: ' + a.target);
  a.mine.forEach((x) => assert.ok(x.pHit < 0.95, `${x.name} listed with a trivial requirement (${x.pHit})`));
  const g = a.mine.find((x) => x.name === 'Gibbs');
  assert.ok(g && g.need > 6, 'Gibbs needs a real score to be safe, not the minimum: ' + (g && g.need));
  assert.ok(!a.mine.some((x) => x.name === 'Spare'), 'a player with almost no spread is not listed');
  assert.ok(a.path.length >= 1, 'a path is still offered when the pod is likely');
  console.log('synthetic 4 ok:', headline(a), '| target', a.target.toFixed(2));
}

// ---- nothing left to play: the headline says so instead of "no single player decides it"
{
  const N = 2000;
  const me = new Float32Array(N).fill(199.9), R = new Float32Array(N).fill(150), cut = new Float32Array(N).fill(150);
  const a = analyze({ N, team: 0, tot: [me, R], cut: [cut], podOf: [0, 0], scores: [], others: [], members: [] }, 'win', { cur: [199.9, 150], names: ['me', 'Rival'], oppP: [0.98, 0.02], nLeft: 0, bars: {} });
  assert.ok(/nothing left to play \(final lineup 199\.9\)/.test(headline(a, 'win')), headline(a, 'win'));
  console.log('nothing-left ok:', headline(a, 'win'));
}

// ---- beat chances: P(player clears the bar the caller gives for his team)
{
  const N = 10000, rnd = rng(5);
  const A = new Float32Array(N), K = new Float32Array(N), me = new Float32Array(N), R = new Float32Array(N), cut = new Float32Array(N);
  for (let s = 0; s < N; s++) { A[s] = rnd() * 20; K[s] = rnd() * 10; me[s] = 100 + A[s]; R[s] = 105 + K[s]; cut[s] = R[s]; }
  const trace = { N, team: 0, tot: [me, R], cut: [cut], podOf: [0, 0], scores: [A], members: [{ id: 'A', name: 'Gibbs', pos: 'RB', team: 'D' }],
    others: [{ id: 'K', name: 'Walker', pos: 'RB', team: 'S', owners: [1], scores: K }] };
  const a = analyze(trace, 'adv', { cur: [50, 50], names: ['me', 'Rival'], oppP: [0.5, 0.5], bars: { 0: { A: 15 }, 1: { K: 5 } }, nLeft: 1 });
  assert.ok(Math.abs(a.beat['0|A'] - 0.25) < 0.02, 'Gibbs beats 15 about a quarter of the time: ' + a.beat['0|A']);
  assert.ok(Math.abs(a.beat['1|K'] - 0.5) < 0.02, 'Walker beats 5 about half the time: ' + a.beat['1|K']);
  console.log('beat chances ok');
}

// ---- the real engine: the trace agrees with the ordinary summary
{
  const text = fs.readFileSync(new URL('./fixtures/dk_sample.csv', import.meta.url), 'utf8');
  const imp = importCsvText(text, 'dk_sample.csv', 'f1');
  const pod = imp.pods[0];
  const mine = pod.teams.find((t) => t.mine);
  const SET = { pPlay: {}, mean: {}, actual: {}, params: { n: 8000, corrScale: 1, volScale: 1 } };
  const data = buildPodsData([pod], 'dk', SET, { selected: mine.id });
  const res = runSim(buildModel(data, engineSettings('dk', SET, { n: 8000, light: true, trace: true })));
  const tr = res.trace;
  assert.ok(tr && tr.N === 8000 && tr.tot.length === pod.teams.length && tr.scores.length === mine.players.length, 'trace shape');
  const me = res.teams.findIndex((t) => t.isMe);
  assert.equal(tr.team, me);
  const advFromTrace = goalMask(tr, 'adv').reduce((s, v) => s + v, 0) / tr.N;
  assert.ok(Math.abs(advFromTrace - res.teams[me].pAdv) < 1e-9, `trace advance ${advFromTrace} vs summary ${res.teams[me].pAdv}`);
  const winFromTrace = goalMask(tr, 'win').reduce((s, v) => s + v, 0) / tr.N;
  assert.ok(winFromTrace <= advFromTrace + 1e-12 && Math.abs(winFromTrace - res.teams[me].pWin) < 0.01, 'win share ' + winFromTrace + ' vs ' + res.teams[me].pWin);
  const meanTot = tr.tot[me].reduce((s, v) => s + v, 0) / tr.N;
  assert.ok(Math.abs(meanTot - res.teams[me].mean) < 0.01, 'mean total matches');
  const cur = pod.teams.map(() => 0);
  const a = analyze(tr, 'adv', { cur, names: pod.teams.map((t) => t.user) });
  assert.ok(Math.abs(a.p - res.teams[me].pAdv) < 1e-9);
  assert.ok(a.mine.length > 0 && a.opps.length >= 0, 'finds players');
  console.log('engine trace ok: advance', (a.p * 100).toFixed(1) + '%', '|', headline(a));
}
console.log('needs checks passed');
