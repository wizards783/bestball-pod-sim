// Tests for in-game (live) projections: the maths, the ESPN/Sleeper -> per-player entries, and the engine using them.
import assert from 'node:assert/strict';
import { remainingSeconds, parseLiveGames, buildLiveEntries, fetchLive } from '../src/data/liveGame.js';
import { bestBallPoints } from '../src/lab/standings.js';
import { scriptTilt, scriptFactor, sigmaRem, posteriorActive, SCRIPT_K } from '../src/sim/liveMath.js';
import { U, buildPodsData, engineSettings } from '../src/lab/labData.js';
import { buildModel, runSim } from '../src/sim/engine.js';

// 1. clock
assert.equal(remainingSeconds(1, 900), 3600); assert.equal(remainingSeconds(2, 0), 1800); assert.equal(remainingSeconds(4, 60), 60);
assert.equal(remainingSeconds(4, 0), 0); assert.equal(remainingSeconds(5, 400), 400); assert.equal(remainingSeconds(5, 900), 600);

// 2. maths
assert.ok(Math.abs(sigmaRem(0.8, 1) - 0.8) < 1e-9, 'full game: spread unchanged');
let prev = 0; for (const r of [1, 0.75, 0.5, 0.25, 0.1, 0.02]) { const s = sigmaRem(0.8, r); assert.ok(s > prev, 'relative spread grows as time runs out'); prev = s; }
assert.ok(sigmaRem(2.5, 0.001) <= 2.0 + 1e-9, 'capped');
// absolute spread of the remainder shrinks like sqrt(time): CV_rem * mean_rem = sqrt(exp(s_rem^2)-1) * r*mu  = sqrt((exp(s^2)-1) r) mu
const sdRatio = (s, r) => Math.sqrt((Math.exp(sigmaRem(s, r) ** 2) - 1)) * r / Math.sqrt(Math.exp(s * s) - 1);
assert.ok(Math.abs(sdRatio(0.7, 0.25) - 0.5) < 1e-6 && Math.abs(sdRatio(0.7, 0.04) - 0.2) < 1e-6, 'sd of what is left ~ sqrt(share left)');
assert.ok(scriptTilt(18, 0.15) > scriptTilt(7, 0.15) && scriptTilt(18, 0.15) > 0.85 && scriptTilt(-18, 0.15) < -0.85);
assert.ok(scriptTilt(7, 0.95) < 0.35, 'a 7-point lead in the first quarter barely matters');
assert.ok(scriptTilt(7, 0.1) > scriptTilt(7, 0.9), 'the same lead matters more late');
assert.ok(scriptFactor('RB', 0.9) > 1 && scriptFactor('WR', 0.9) < 1 && scriptFactor('QB', 0.9) < 1 && scriptFactor('TE', 0.9) < 1, 'leading: run more, throw less');
assert.ok(scriptFactor('RB', -0.9) < 1 && scriptFactor('WR', -0.9) > 1, 'trailing: the reverse');
assert.equal(scriptFactor('WR', 0.9, 0), 1); assert.equal(scriptFactor('K', 0.9), 1);
assert.ok(Math.abs(scriptFactor('WR', 1) - (1 + SCRIPT_K.WR)) < 1e-12);
assert.equal(posteriorActive(0.5, 0.05), 0.5); assert.equal(posteriorActive(1, 0.8), 1);
assert.ok(posteriorActive(0.5, 0.6) < 0.2 && posteriorActive(0.5, 0.6) > 0, 'a questionable player with no touches late is probably out');

// 3. scoreboard -> game records
const ev = (id, away, home, state, period, clock, as, hs, name = 'STATUS_IN_PROGRESS') => ({
  id, date: '2026-12-18T01:15Z',
  status: { clock, displayClock: '', period, type: { name, state, completed: state === 'post', shortDetail: 'x' } },
  competitions: [{ competitors: [{ homeAway: 'home', score: String(hs), team: { abbreviation: home } }, { homeAway: 'away', score: String(as), team: { abbreviation: away } }] }],
});
const board = (events) => ({ week: { number: U.meta.week }, events });
let games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'in', 1, 654, 0, 0)]));
assert.equal(games.length, 1); assert.equal(games[0].state, 'in'); assert.equal(games[0].remSec, 3 * 900 + 654);
assert.equal(parseLiveGames(board([ev('2', 'SEA', 'PHI', 'pre', 0, 0, 0, 0, 'STATUS_SCHEDULED')]))[0].state, 'pre');
assert.equal(parseLiveGames(board([ev('3', 'SEA', 'PHI', 'post', 4, 0, 20, 10, 'STATUS_FINAL')]))[0].state, 'post');
assert.equal(parseLiveGames(board([ev('4', 'SEA', 'PHI', 'in', 2, 0, 3, 0, 'STATUS_HALFTIME')]))[0].remSec, 1800);

// 4. players -> entries
const byName = (n) => U.players.find((p) => p.name === n);
const hampton = byName('Omarion Hampton'), njoku = byName('David Njoku');
const sfWR = U.players.find((p) => p.team === 'SF' && p.pos === 'WR' && p.p > 0), lacWR = U.players.find((p) => p.team === 'LAC' && p.pos === 'WR' && p.p > 0);
assert.ok(hampton && njoku && sfWR && lacWR);
const rows = [
  { player_id: hampton.id, stats: { rush_att: 4, rush_yd: 21, fum_lost: 1 } },
  { player_id: njoku.id, stats: { rec: 1, rec_yd: 19, rec_tgt: 1 } },
];
let live = buildLiveEntries(games, rows);
assert.equal(live.games.length, 1);
assert.ok(Math.abs(live.entries.dk[hampton.id].off - (2.1 - 1)) < 1e-9, 'DK: 21 yds + fumble lost (-1)');
assert.ok(Math.abs(live.entries.ud[hampton.id].off - (2.1 - 2)) < 1e-9, 'UD: fumble lost is -2');
assert.ok(Math.abs(live.entries.dk[njoku.id].off - 2.9) < 1e-9 && Math.abs(live.entries.ud[njoku.id].off - 2.4) < 1e-9);
assert.equal(live.entries.dk[njoku.id].has, true); assert.equal(live.entries.dk[sfWR.id].has, false);
assert.ok(Math.abs(live.entries.dk[njoku.id].r - 3354 / 3600) < 1e-9);
assert.ok(!(U.players.find((p) => p.team === 'SEA').id in live.entries.dk), 'players in other games are untouched');
assert.ok(Math.abs(live.entries.dk[lacWR.id].gs - 1) < 0.02, 'level score early: no script effect');

// late, LAC up 28-10 on the line's favourite SF (SF -11.5): LAC runs, SF throws
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'in', 4, 420, 10, 28)]));
live = buildLiveEntries(games, rows);
assert.ok(live.entries.dk[hampton.id].gs > 1.07, 'leading RB: more carries'); assert.ok(live.entries.dk[lacWR.id].gs < 0.9, 'leading WR: fewer targets');
assert.ok(live.entries.dk[sfWR.id].gs > 1.08, 'trailing WR: more targets');
assert.ok(Math.abs(live.entries.dk[njoku.id].r - 420 / 3600) < 1e-9);
assert.equal(buildLiveEntries(games, rows, { strength: 0 }).entries.dk[lacWR.id].gs, 1, 'strength 0 switches the script effect off');
// a lead the line expected is not a script change: SF is -11.5, so at halftime it is "supposed" to be up about 5.75
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'in', 3, 900, 11, 5)]));      // SF up 6 with half the game left: on script
assert.ok(Math.abs(buildLiveEntries(games, rows).entries.dk[sfWR.id].gs - 1) < 0.06, 'a lead the line expected is not a script change');
// a finished game with posted stats: nothing left to play
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'post', 4, 0, 20, 27, 'STATUS_FINAL')]));
live = buildLiveEntries(games, [...rows, { player_id: sfWR.id, stats: { rec: 5, rec_yd: 60 } }]);
assert.ok(live.entries.dk[njoku.id].r <= 0.001 && live.entries.dk[sfWR.id].r <= 0.001, 'final: sliver left');
assert.equal(buildLiveEntries(games, rows).games.length, 0, 'a final game with stats for only one team is left to the final-score lock');
assert.equal(buildLiveEntries(games, []).games.length, 0, 'a final game with no stats yet is left to the final-score lock');

// 5. the engine: simulate only the rest of the game
const A = U.players.filter((p) => p.pos === 'QB' && p.p === 1).sort((a, b) => b.mean - a.mean)[0];
const C = U.players.find((p) => p.pos === 'RB' && p.p === 1 && p.team !== A.team);
const quest = U.players.find((p) => p.p === 1 && ['RB', 'WR', 'TE'].includes(p.pos) && p.mean > 5 && p.id !== C.id);   // made 50% to play below, so this never depends on who is questionable in the refreshed data
const Q = 0.5;
const pod = (ids1, ids2) => ({ key: 'p1', k: 1, lineup: 'std', contest: 'T', contestShort: 'T', podNo: 1, size: 2, fee: 0, prize: 0, teams: [{ id: 'a', user: 'me', mine: true, players: ids1 }, { id: 'b', user: 'rival', players: ids2 }] });
const P = pod([A.id], [C.id]);
const data = buildPodsData([P], 'dk', { pPlay: {} }, {});
const baseMean = data.players.find((p) => p.id === A.id).baseMean;
const run = (liveMap, n = 40000, pd = data, extra = {}) => runSim(buildModel(pd, { ...engineSettings('dk', { pPlay: {}, mean: {}, actual: {}, params: { n, seed: 7 } }), live: liveMap, ...extra })).teams[0];
const pre = run({});
assert.ok(Math.abs(pre.mean - baseMean) / baseMean < 0.03, `no live state = pre-game mean (${pre.mean.toFixed(2)} vs ${baseMean.toFixed(2)})`);
const half = run({ [A.id]: { off: 10, r: 0.5, gs: 1, has: true, e: 0.5 } });
assert.ok(Math.abs(half.mean - (10 + 0.5 * baseMean)) < 0.05 * baseMean, `points so far + half the projection (${half.mean.toFixed(2)})`);
assert.ok(half.sd < pre.sd * 0.85 && half.sd > pre.sd * 0.55, `half a game left: spread ~ 0.7x (${half.sd.toFixed(2)} vs ${pre.sd.toFixed(2)})`);
const late = run({ [A.id]: { off: 18, r: 1 / 60, gs: 1, has: true, e: 0.98 } });
assert.ok(Math.abs(late.mean - (18 + baseMean / 60)) < 0.15, `one minute left: his score plus 1/60 of a game (${late.mean.toFixed(2)} vs ${(18 + baseMean / 60).toFixed(2)})`);
assert.ok(late.sd < 0.25 * pre.sd, `one minute left: almost no variance (${late.sd.toFixed(2)} vs ${pre.sd.toFixed(2)})`);
const script = run({ [A.id]: { off: 10, r: 0.5, gs: 1.2, has: true, e: 0.5 } });
assert.ok(Math.abs((script.mean - 10) / (half.mean - 10) - 1.2) < 0.06, 'game-script factor scales the remaining projection');
const fin = run({ [A.id]: { off: 21.5, r: 0.0005, gs: 1, has: true, e: 1 } });
assert.ok(Math.abs(fin.mean - 21.5) < 0.05 && fin.sd < 0.1, 'a finished game is just his score');

// a stat line proves a questionable player is playing; no stat line late in the game makes it less likely
const dq = buildPodsData([pod([quest.id], [C.id])], 'dk', { pPlay: {} }, {});
const mq = (lv) => buildModel(dq, { ...engineSettings('dk', { pPlay: { [quest.id]: Q }, mean: {}, actual: {}, params: { n: 1000 } }), live: lv });
const pOf = (m) => m.pUp[m.allIdx.get(quest.id)];
assert.ok(Math.abs(pOf(mq({})) - Q) < 1e-9);
assert.equal(pOf(mq({ [quest.id]: { off: 3, r: 0.5, gs: 1, has: true, e: 0.5 } })), 1);
assert.ok(pOf(mq({ [quest.id]: { off: 0, r: 0.3, gs: 1, has: false, e: 0.7 } })) < Q * 0.6, 'no touches by the fourth quarter');
assert.equal(pOf(mq({ [quest.id]: { off: 0, r: 0.95, gs: 1, has: false, e: 0.05 } })), Q, 'too early to tell');
console.log('live projection checks passed');

// 6. standings: best-ball points so far
{
  const it = (pos, pts) => ({ pos, pts });
  const std = [it('QB', 10), it('QB', 30), it('RB', 8), it('RB', 20), it('RB', 15), it('WR', 12), it('WR', 9), it('WR', 7), it('WR', 18), it('TE', 5), it('TE', 6)];
  // QB 30, RB 20+15, WR 18+12+9, TE 6, FLEX = best leftover (RB 8 vs WR 7 vs TE 5 -> 8)
  assert.equal(bestBallPoints(std, false), 30 + 35 + 39 + 6 + 8, 'standard lineup');
  // superflex: 2 WR (18, 12), FLEX = best leftover non-QB (WR 9), SUPERFLEX = max(next non-QB 8, backup QB 10) = 10, QB 30
  assert.equal(bestBallPoints(std, true), 30 + 35 + 30 + 6 + 9 + 10, 'superflex lineup uses the backup QB when he beats the next flex');
  assert.equal(bestBallPoints([], false), 0); assert.equal(bestBallPoints([it('QB', 12.5)], true), 12.5, 'short rosters are fine');
}

// 7. the stats endpoint (Sleeper) is only read while a game is in progress or has just ended; idle polls only touch ESPN's scoreboard
{
  const H = 3600000, now = Date.parse('2026-12-20T15:00:00Z');
  const calls = [];
  const ev2 = (id, state, startMs) => ({
    id, date: new Date(startMs).toISOString(),
    status: { clock: 600, displayClock: '10:00', period: 2, type: { name: 'X', state, completed: state === 'post', shortDetail: 'x' } },
    competitions: [{ competitors: [{ homeAway: 'home', score: '7', team: { abbreviation: 'LAC' } }, { homeAway: 'away', score: '3', team: { abbreviation: 'SF' } }] }],
  });
  let board2 = null;
  globalThis.fetch = async (url) => { calls.push(String(url)); const u = String(url); return { ok: true, json: async () => (u.includes('espn.com') ? board2 : []) }; };
  const poll = async (events) => { calls.length = 0; board2 = { week: { number: U.meta.week }, events }; const snap = await fetchLive({ now }); return { snap, espn: calls.filter((u) => u.includes('espn.com')).length, sleeper: calls.filter((u) => u.includes('sleeper.com')).length }; };
  let r = await poll([ev2('1', 'pre', now + 26 * H)]);
  assert.deepEqual([r.espn, r.sleeper], [1, 0], 'nothing started: scoreboard only'); assert.equal(r.snap.nextStart, now + 26 * H); assert.equal(r.snap.overdue, false);
  r = await poll([ev2('1', 'in', now - H)]);
  assert.deepEqual([r.espn, r.sleeper], [1, 1], 'game in progress: stats are read'); assert.equal(r.snap.inPlay, 1);
  r = await poll([ev2('1', 'post', now - 10 * H), ev2('2', 'pre', now + 2 * H)]);
  assert.deepEqual([r.espn, r.sleeper], [1, 0], 'only old finals: stats are not read'); assert.equal(r.snap.nextStart, now + 2 * H);
  r = await poll([ev2('1', 'post', now - 3.5 * H)]);
  assert.deepEqual([r.espn, r.sleeper], [1, 1], 'a game that just ended gets one last stats read');
  r = await poll([ev2('1', 'pre', now - 60000)]);
  assert.deepEqual([r.espn, r.sleeper], [1, 0], 'past kickoff but still "pre": no stats yet'); assert.equal(r.snap.overdue, true, 'flagged so the page looks again soon');
  calls.length = 0; board2 = { week: { number: 99 }, events: [ev2('1', 'in', now - H)] };
  await fetchLive({ now }); assert.equal(calls.filter((u) => u.includes('sleeper.com')).length, 0, 'a different week: nothing read');
}
console.log('standings + polling checks passed');
