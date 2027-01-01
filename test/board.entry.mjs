// Tests for the live board pieces: shared pod ranking, the odds-history store and the game-time axis.
import assert from 'node:assert/strict';
import { playersLeft, rankPod, bestBallPoints, bestBallLineup, crackBar } from '../src/lab/standings.js';
import { emptyHistory, recordSnapshot, insertReading, seriesFor, sumSeries, saveHistory, loadHistory } from '../src/lab/history.js';
import { buildCheckpoints, covered } from '../src/lab/checkpoints.js';
import { buildAxis, etLabel } from '../src/lab/timeAxis.js';

// ---- rankPod: ties share a rank, margin is measured against the cut
{
  const rows = [{ cur: 30, proj: 150 }, { cur: 20, proj: 160 }, { cur: 20, proj: 140 }, { cur: 5, proj: 155 }];
  const r = rankPod(rows, 2);
  assert.deepEqual(r.map((x) => x.rLive), [1, 2, 2, 4]);
  assert.deepEqual(r.map((x) => x.tieLive), [false, true, true, false]);
  assert.deepEqual(r.map((x) => x.rProj), [3, 1, 4, 2]);
  // top 2 by live points, tie broken by projection: team 0 and team 1 are in a spot
  assert.deepEqual(r.map((x) => x.inSpot), [true, true, false, false]);
  assert.equal(r[0].margin, 10);            // 30 vs the first team out (20)
  assert.equal(r[1].margin, 0);             // level with the first team out
  assert.equal(r[2].margin, 0);             // level with the last team in
  assert.equal(r[3].margin, -15);
  assert.equal(rankPod([{ cur: 3, proj: 1 }], 2)[0].margin, null);   // nobody out: nothing to be ahead of
  console.log('rankPod ok');
}

// ---- playersLeft: in progress vs not started, projected for more than 0 only
{
  const all = ['live', 'pre', 'done', 'pinned', 'out', 'zero', 'edited', 'preOut', 'preZero', 'over'];
  const byId = new Map(all.map((id) => [id, { team: id, p: /out/i.test(id) ? 0 : 1, mean: /zero/i.test(id) ? 0 : 9 }]));
  const on = { r: 0.5 }, now = 1000;
  const games = [{ away: 'live', home: 'x', start: 500, state: 'pre' }, { away: 'pre', home: 'y', start: 2000, state: 'pre' }, { away: 'over', home: 'z', start: 1, state: 'post' }];
  const ctx = { byId, games, now, pins: { pinned: 0 }, liveMap: { live: on, done: { r: 0.0005 }, pinned: on, out: on, zero: on, edited: on }, pPlay: { edited: 0 }, mean: {} };
  const ids = [...all, 'unknown'];
  assert.deepEqual(playersLeft(ids, ctx), { playing: ['live'], yet: ['pre'] });
  assert.deepEqual(playersLeft(ids, { ...ctx, pPlay: { out: 0.5, preOut: 1 }, mean: { zero: 4, live: 0, preZero: 2, pre: 0 } }), { playing: ['out', 'zero', 'edited'], yet: ['preOut', 'preZero'] }, 'your edits win over the defaults');
  assert.deepEqual(playersLeft(['live', 'pre', 'over'], { ...ctx, liveMap: {} }), { playing: [], yet: ['live', 'pre'] }, 'past kickoff time but not under way yet: still to play');
  assert.deepEqual(playersLeft(['live', 'pre', 'over'], { ...ctx, liveMap: null }), { playing: [], yet: ['pre'] }, 'tracking off: kickoff time decides');
  console.log('playersLeft ok');
}

// ---- history: encode, dedupe, thin, new teams mid-week, round trip
{
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, v); } };
  let h = emptyHistory(2026, 15);
  const T = 1_000_000_000_000, MIN = 60000;
  h = recordSnapshot(h, 'dk', ['a', 'b'], [0.25, 0.5], { t: T, rec: 'r0', fin: 0, ip: 0 });
  assert.equal(h.dk.snaps.length, 1, 'first snapshot kept');
  assert.equal(recordSnapshot(h, 'dk', ['a', 'b'], [0.3, 0.5], { t: T + 10 * MIN, rec: 'r0', fin: 0, ip: 0 }), h, 'same live state: not recorded');
  assert.equal(recordSnapshot(h, 'dk', ['a', 'b'], [0.3, 0.5], { t: T - 5, rec: 'r1', fin: 0, ip: 1 }), h, 'out-of-order reading ignored');
  assert.equal(recordSnapshot(h, 'dk', ['a', 'b'], [0.3, 0.5], { t: T + 1 * MIN, rec: 'r1', fin: 0, ip: 0 }), h, 'too soon after the last one');
  h = recordSnapshot(h, 'dk', ['a', 'b'], [0.3, 0.45], { t: T + 5 * MIN, rec: 'r1', fin: 0, ip: 1 });
  assert.equal(h.dk.snaps.length, 2);
  h = recordSnapshot(h, 'dk', ['a', 'b'], [0.9, 0.05], { t: T + 6 * MIN, rec: 'r2', fin: 1, ip: 1 });   // a final score locked: kept even though it is soon
  assert.equal(h.dk.snaps.length, 3);
  h = recordSnapshot(h, 'dk', ['a', 'b', 'c'], [0.9, 0.05, 0.4], { t: T + 20 * MIN, rec: 'r3', fin: 1, ip: 1 });   // a team added later
  const sa = seriesFor(h, 'dk', 'a'), sc = seriesFor(h, 'dk', 'c');
  assert.equal(sa.length, 4); assert.equal(sc.length, 1, 'late team has only its own readings');
  assert.ok(Math.abs(sa[0].p - 0.25) < 0.003 && Math.abs(sa[3].p - 0.9) < 0.003, 'stored closely enough');
  assert.equal(seriesFor(h, 'dk', 'nope').length, 0);
  assert.ok(Math.abs(seriesFor(recordSnapshot(emptyHistory(2026, 15), 'dk', ['x'], [1234.56], { t: T, rec: 'd', fin: 0, ip: 0 }), 'dk', 'x')[0].p - 1234.56) < 0.01, 'dollar amounts survive');
  // round trip through storage
  assert.ok(saveHistory(h, ls));
  const back = loadHistory(2026, 15, ls);
  assert.equal(back.dk.snaps.length, 4); assert.deepEqual(seriesFor(back, 'dk', 'b'), seriesFor(h, 'dk', 'b'));
  assert.equal(loadHistory(2026, 16, ls).dk.snaps.length, 0, 'a different week starts empty');
  // quota: storage that rejects big writes gets a thinned copy
  let big = emptyHistory(2026, 15);
  for (let i = 0; i < 40; i++) big = recordSnapshot(big, 'dk', Array.from({ length: 300 }, (_, j) => 'k' + j), Array.from({ length: 300 }, () => Math.random()), { t: T + i * 10 * MIN, rec: 'r' + i, fin: 0, ip: 1 });
  const small = { getItem: ls.getItem, setItem: (k, v) => { if (v.length > 12000) throw new Error('quota'); ls.setItem(k, v); } };
  const kept = saveHistory(big, small);
  assert.ok(kept && kept.dk.snaps.length < 40 && kept.dk.snaps.length >= 2, 'thinned to fit: ' + (kept && kept.dk.snaps.length));
  assert.equal(kept.dk.snaps[0].t, big.dk.snaps[0].t); assert.equal(kept.dk.snaps[kept.dk.snaps.length - 1].t, big.dk.snaps[39].t, 'first and last survive');
  // portfolio sum across two formats (step function, starts when both have a reading)
  let g = emptyHistory(2026, 15);
  g = recordSnapshot(g, 'dk', ['a', 'b'], [0.5, 0.25], { t: T, rec: 'x', fin: 0, ip: 0 });
  g = recordSnapshot(g, 'ud', ['u'], [0.5], { t: T + 10 * MIN, rec: 'y', fin: 0, ip: 0 });
  g = recordSnapshot(g, 'dk', ['a', 'b'], [1, 0], { t: T + 30 * MIN, rec: 'z', fin: 1, ip: 0 });
  const ss = sumSeries(g, [{ fmt: 'dk', keys: ['a', 'b'] }, { fmt: 'ud', keys: ['u'] }]);
  assert.equal(ss.length, 2); assert.ok(Math.abs(ss[0].p - 1.25) < 0.02 && Math.abs(ss[1].p - 1.5) < 0.02, JSON.stringify(ss));
  console.log('history ok');
}

// ---- time axis: idle gaps are squeezed, order is kept, windows merge
{
  const D = (day, h, m = 0) => Date.UTC(2026, 11, day, h + 5, m);          // Dec <day> at h:m Eastern (EST = UTC-5)
  const starts = [D(17, 20, 15), D(19, 13), D(19, 16, 30), D(20, 13), D(20, 13), D(20, 16, 5), D(20, 16, 25), D(20, 20, 20), D(21, 20, 15)];
  const ax = buildAxis(starts);
  assert.equal(ax.windows.length, 4, 'TNF | Sat | Sun (merged) | Mon');
  assert.equal(etLabel(ax.windows[0].start), 'Thu 8:15 PM ET');
  assert.equal(etLabel(ax.windows[2].start), 'Sun 1:00 PM ET');
  assert.equal(ax.windows[2].kicks.length, 4, 'distinct kickoff times inside the merged Sunday window');
  const realSpan = ax.last - ax.first;                                         // ~4.1 days of wall clock
  const playHours = ax.windows.reduce((s, w) => s + (w.end - w.start) / 3600000, 0);
  assert.ok(ax.total < playHours + 10, 'axis is about the hours of play plus thin breaks, not the days: ' + ax.total.toFixed(1) + ' vs ' + (realSpan / 3600000).toFixed(0) + 'h');
  // monotone, and idle time between windows gets exactly the fixed break width
  let prev = -1; for (let t = ax.first - 20 * 3600000; t <= ax.last + 20 * 3600000; t += 7 * 60000) { const x = ax.xOf(t); assert.ok(x >= prev - 1e-9 && x >= 0 && x <= ax.total + 1e-9, 'monotone in range'); prev = x; }
  const w0 = ax.windows[0], w1 = ax.windows[1];
  assert.ok(Math.abs((ax.xOf(w1.start) - ax.xOf(w0.end)) - ax.breakW) < 1e-9, 'break between windows has fixed width');
  assert.ok(Math.abs(ax.xOf(w0.start + 3600000) - ax.xOf(w0.start) - 1) < 1e-9, 'one hour of play is one unit');
  assert.ok(ax.xOf(ax.first - 100 * 3600000) === 0 && ax.xOf(ax.last + 100 * 3600000) >= ax.total - ax.postW - 1e-9 + ax.postW - 1e-9, 'far-away readings pin to the ends');
  assert.equal(buildAxis([]), null);
  console.log('time axis ok', ax.windows.map((w) => etLabel(w.start).replace(' ET', '') + ' -> ' + etLabel(w.end).replace(' ET', '')).join(' | '));
}

// ---- checkpoints: pre-game plus the end of each set of games, only once the games are final with stats pulled
{
  const T0 = Date.UTC(2026, 11, 17, 20 + 5, 15), H = 3600000;
  const mk = (id, away, home, start, state, pulled) => ({ id, away, home, start, state, pulled });
  const players = ['A1', 'A2', 'B1', 'C1', 'D1', 'E1', 'F1'].map((id) => ({ id, team: id[0] }));
  const base = { games: {
    g1: mk('g1', 'A', 'B', T0, 'post', true),                       // Thu night
    g2: mk('g2', 'C', 'D', T0 + 3 * 24 * H, 'post', true),          // Sun 1:00
    g3: mk('g3', 'E', 'F', T0 + 3 * 24 * H + 3.5 * H, 'in', false), // Sun 4:25, still on
  }, scores: { A1: [10, 8], A2: [0, 0], B1: [20, 15], C1: [5, 4], D1: [7, 6] } };
  const now = T0 + 3 * 24 * H + 4 * H;
  const cps = buildCheckpoints(base, players, now);
  assert.deepEqual(cps.map((c) => c.rec), ['baseline', 'cp:0', 'cp:1'], 'pre-game, Thu night, Sun 1:00 (4:25 is not final)');
  assert.equal(cps[0].t, T0 - 60000); assert.deepEqual(cps[0].pins.dk, {}); assert.equal(cps[0].fin, 0);
  assert.deepEqual(Object.keys(cps[1].pins.dk).sort(), ['A1', 'A2', 'B1'], 'Thursday only has Thursday players locked'); assert.equal(cps[1].fin, 3);
  assert.deepEqual(Object.keys(cps[2].pins.dk).sort(), ['A1', 'A2', 'B1', 'C1', 'D1'], 'cumulative'); assert.equal(cps[2].fin, 5);
  assert.deepEqual(cps[2].pins.ud, { A1: 8, A2: 0, B1: 15, C1: 4, D1: 6 }, 'Underdog points kept separate');
  assert.ok(cps[1].t > T0 + 3 * H && cps[1].t < T0 + 4 * H, 'end of the Thursday game');
  assert.ok(cps.every((c, i) => i === 0 || c.t > cps[i - 1].t) && cps[2].t <= now, 'in time order and never in the future');
  // a group whose stats have not been pulled stops the chain
  const half = { ...base, games: { ...base.games, g2: mk('g2', 'C', 'D', T0 + 3 * 24 * H, 'post', false) } };
  assert.deepEqual(buildCheckpoints(half, players, now).map((c) => c.rec), ['baseline', 'cp:0']);
  assert.deepEqual(buildCheckpoints({ games: {}, scores: {} }, players), [], 'no schedule, no checkpoints');
  // coverage: a real reading with the same locked count stands in for the checkpoint; reconstructed ones are not redone
  const snap = (t, rec, fin) => ({ t, rec, fin, ip: 0, a: new Uint8Array(1) });
  assert.equal(covered([], cps[0], T0), false);
  assert.equal(covered([snap(T0 - 5 * H, 'x', 0)], cps[0], T0), true, 'a real pre-game reading covers the baseline');
  assert.equal(covered([snap(T0 + 1, 'x', 0)], cps[0], T0), false, 'a reading after kickoff does not');
  assert.equal(covered([snap(T0 + 4 * H, 'x', 3)], cps[1], T0), true, 'real reading after Thursday final (3 locked)');
  assert.equal(covered([snap(T0 + 4 * H, 'x', 3)], cps[2], T0), false);
  assert.equal(covered([snap(T0 + 5, 'cp:0', 3)], cps[2], T0), false, 'different tag and different count');
  assert.equal(covered([snap(1, 'cp:1', 99)], cps[2], T0), true, 'already reconstructed');
  // inserting a reconstructed reading keeps time order and fills new teams
  let h = emptyHistory(2026, 15);
  h = recordSnapshot(h, 'dk', ['a', 'b'], [0.5, 0.5], { t: T0 + 10 * H, rec: 'live', fin: 3, ip: 0 });
  h = insertReading(h, 'dk', ['a', 'b'], [0.4, 0.6], { t: T0 - 60000, rec: 'baseline', fin: 0 });
  h = insertReading(h, 'dk', ['a', 'b'], [0.45, 0.55], { t: T0 + 4 * H, rec: 'cp:0', fin: 3 });
  assert.deepEqual(h.dk.snaps.map((s) => s.rec), ['baseline', 'cp:0', 'live'], 'sorted by time');
  assert.equal(insertReading(h, 'dk', ['a', 'b'], [0, 1], { t: T0, rec: 'cp:0', fin: 3 }), h, 'same tag is not added twice');
  assert.deepEqual(seriesFor(h, 'dk', 'a').map((p) => Math.round(p.p * 100)), [40, 45, 50]);
  // a real reading can still be added afterwards (it is later than every reconstructed one)
  h = recordSnapshot(h, 'dk', ['a', 'b'], [0.7, 0.3], { t: T0 + 11 * H, rec: 'live2', fin: 5, ip: 1 });
  assert.equal(h.dk.snaps.length, 4);
  console.log('checkpoints ok');
}
// ---- bestBallLineup / crackBar: what a player still to finish has to score before he adds anything
{
  const P = (name, pos, pts) => ({ name, pos, pts });
  const roster = [P('Qb', 'QB', 20), P('R1', 'RB', 15), P('R2', 'RB', 12), P('R3', 'RB', 6.8), P('W1', 'WR', 10), P('W2', 'WR', 9), P('W3', 'WR', 8), P('T1', 'TE', 5)];
  const lu = bestBallLineup(roster, false);
  assert.deepEqual(lu.map((l) => l.slot), ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX']);
  assert.equal(lu.reduce((x, l) => x + l.pts, 0), bestBallPoints(roster, false), 'slots add up to the lineup score');
  assert.equal(lu[7].item.name, 'R3', 'the flex is the best leftover');
  // a new RB has to beat the 6.8 in the flex
  let c = crackBar(roster, false, 'RB');
  assert.ok(Math.abs(c.bar - 6.8) < 1e-3 && c.slot === 'FLEX' && c.replaces.name === 'R3', JSON.stringify(c));
  // a new TE has to beat the starting TE (the old TE would only fall into a flex that holds 6.8)
  c = crackBar(roster, false, 'TE');
  assert.ok(Math.abs(c.bar - 5) < 1e-3 && c.slot === 'TE' && c.replaces.name === 'T1', JSON.stringify(c));
  // a new WR has to beat the third WR, who then drops to the flex only if he beats 6.8 (he does: 8 > 6.8)
  c = crackBar(roster, false, 'WR');
  assert.ok(Math.abs(c.bar - 6.8) < 1e-3 && c.replaces.name === 'R3', 'WR bar is the flex: ' + JSON.stringify(c));
  // an empty TE slot: any points count
  const noTe = roster.filter((r) => r.pos !== 'TE');
  c = crackBar(noTe, false, 'TE');
  assert.ok(c.bar < 0.01 && c.replaces === null && c.slot === 'TE', JSON.stringify(c));
  // superflex: a backup QB competes for the SUPERFLEX with the best leftover non-QB
  const sfR = [P('Qb', 'QB', 20), P('R1', 'RB', 15), P('R2', 'RB', 12), P('R3', 'RB', 7), P('R4', 'RB', 4), P('W1', 'WR', 10), P('W2', 'WR', 9), P('T1', 'TE', 5)];
  const sfLu = bestBallLineup(sfR, true);
  assert.deepEqual(sfLu.map((l) => l.slot), ['QB', 'RB', 'RB', 'WR', 'WR', 'TE', 'FLEX', 'SUPERFLEX']);
  assert.equal(sfLu.reduce((x, l) => x + l.pts, 0), bestBallPoints(sfR, true));
  c = crackBar(sfR, true, 'QB');
  assert.ok(Math.abs(c.bar - 4) < 1e-3 && c.slot === 'SUPERFLEX' && c.replaces.name === 'R4', 'backup QB bar: ' + JSON.stringify(c));
  assert.equal(crackBar(roster, false, 'K'), null, 'a kicker can never crack the lineup');
  console.log('lineup bars ok');
}
console.log('board checks passed');

// team menu: A to Z whatever the case, searchable by any part of the name, and each row still points at the right team
{
  const { findTeams } = await import('../src/components/TeamPicker.jsx');
  const T = [{ name: 'zed' }, { name: 'Bob_10', isMe: true }, { name: 'alice' }, { name: 'bob_9' }, { name: 'Carl' }];
  assert.deepEqual(findTeams(T).map((t) => t.name), ['alice', 'bob_9', 'Bob_10', 'Carl', 'zed']);
  assert.ok(findTeams(T).every((t) => T[t.i].name === t.name));
  assert.deepEqual(findTeams(T, 'BOB').map((t) => t.i), [3, 1]);
  assert.deepEqual(findTeams(T, '', (i) => i !== 0).length, 4); assert.equal(findTeams(T, 'nobody').length, 0);
  console.log('team menu ok');
}
