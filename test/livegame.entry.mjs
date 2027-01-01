// Tests for in-game (live) projections: the maths, the ESPN/Sleeper -> per-player entries, and the engine using them.
import assert from 'node:assert/strict';
import { remainingSeconds, parseLiveGames, parseSituation, openingTeam, buildLiveEntries, fetchLive } from '../src/data/liveGame.js';
import { bestBallPoints } from '../src/lab/standings.js';
import { scriptTilt, scriptFactor, sigmaRem, posteriorActive, remainingShare, futureDrives } from '../src/sim/liveMath.js';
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
assert.ok(scriptTilt(18, 0.15) > scriptTilt(7, 0.15) && scriptTilt(18, 0.15) > 0.75 && scriptTilt(-18, 0.15) < -0.75);
assert.ok(scriptTilt(7, 0.95) < 0.35, 'a 7-point lead in the first quarter barely matters');
assert.ok(scriptTilt(7, 0.1) > scriptTilt(7, 0.9), 'the same lead matters more late');
assert.ok(scriptFactor('WR', 0.9) < 0.5 && scriptFactor('QB', 0.9) < 0.6 && scriptFactor('RB', 0.9) > 1.5 * scriptFactor('WR', 0.9), 'leading: throw less, backs hold up far better');
assert.ok(scriptFactor('WR', -0.9) > scriptFactor('RB', -0.9) && scriptFactor('RB', -0.9) > 1, 'trailing: more throwing, backs gain only through catches');
assert.equal(scriptFactor('WR', 0.9, 0), 1); assert.equal(scriptFactor('K', 0.9), 1);
assert.equal(posteriorActive(0.5, 0.05), 0.5); assert.equal(posteriorActive(1, 0.8), 1);
assert.ok(posteriorActive(0.5, 0.6) < 0.2 && posteriorActive(0.5, 0.6) > 0, 'a questionable player with no touches late is probably out');

// 2b. drives left, possession, field position
{
  const S = (remSec, ball, o = {}) => ({ remSec, period: 4 - Math.floor(Math.max(0, remSec - 1) / 900), ball, yte: 70, down: 1, margin: 0, ...o });
  // drives left never go up as the clock runs, whoever has the ball, and end at 0
  for (const ball of [true, false]) {
    let last = Infinity;
    for (let t = 3600; t >= 0; t -= 10) { const d = futureDrives(S(t, ball)); assert.ok(d <= last + 1e-9 && d >= 0, `drives left only fall (${t}s, ball ${ball})`); last = d; }
    assert.ok(last < 1e-9, 'none left at 0:00');
  }
  // the other team holds the ball for 10 minutes: this team loses more than a drive and a half, and is well below where it stood
  for (const from of [3300, 1500, 840]) {
    const before = futureDrives(S(from, false)), after = futureDrives(S(from - 600, false));
    assert.ok(before - after > 1.4, `10-minute drive costs the waiting team possessions (${before.toFixed(2)} -> ${after.toFixed(2)})`);
    assert.ok(remainingShare('WR', S(from - 600, true)) < remainingShare('WR', S(from, false)) - 0.03, 'even once it gets the ball back');
  }
  for (const pos of ['QB', 'RB', 'WR', 'TE']) {
    for (const t of [3000, 1500, 600, 200, 60]) assert.ok(remainingShare(pos, S(t, true)) > remainingShare(pos, S(t, false)), `having the ball is worth more (${pos}, ${t}s)`);
    const unk = remainingShare(pos, S(300, null)), mid = (remainingShare(pos, S(300, true, { yte: 65 })) + remainingShare(pos, S(300, false, { yte: 65 }))) / 2;
    assert.ok(Math.abs(unk - mid) < 1e-12, 'unknown possession = halfway');
    assert.ok(remainingShare(pos, S(3600, null)) > 0.97 && remainingShare(pos, S(3600, null)) < 1.06, 'kickoff = a full game');
    assert.ok(remainingShare(pos, S(500, true, { down: 4 })) < remainingShare(pos, S(500, true)), '4th down: the drive is probably ending');
  }
  const gap = (t) => remainingShare('WR', S(t, true)) / remainingShare('WR', S(t, false));
  assert.ok(gap(3000) < 1.1 && gap(200) > 1.3, 'possession barely matters early and a lot late');
  assert.ok(remainingShare('RB', S(500, true, { yte: 1 })) > remainingShare('RB', S(500, true)), 'goal line: better for a back');
  assert.ok(remainingShare('WR', S(500, true, { yte: 1 })) < remainingShare('WR', S(500, true)), 'goal line: few receiving yards left');
  assert.ok(remainingShare('WR', S(300, false)) > 300 / 3600, 'late in a half teams run more plays than the clock suggests');
  assert.ok(remainingShare('WR', S(0, null)) > 0.1 && remainingShare('WR', S(0, null, { margin: 3 })) < 0.001, '0:00: only a tie leaves anything (overtime)');
}

// 2b2. second-half kickoff: shifts drives between the teams until halftime, then stops mattering
{
  const at = (remSec, period, kick2) => futureDrives({ remSec, period, ball: false, kick2 });
  assert.ok(Math.abs(at(2400, 2, true) - at(2400, 2, false) - 0.48) < 1e-9 && Math.abs((at(1800, 2, true) + at(1800, 2, false)) / 2 - at(1800, 2)) < 1e-9);
  assert.equal(at(1500, 3, true), at(1500, 3, false)); assert.equal(at(1800, 3, true), at(1800, 3));
  assert.equal(openingTeam({ drives: { previous: [{ team: { id: 24 }, start: { period: { number: 1 } } }] } }), '24');
  assert.equal(openingTeam({ drives: { current: { team: { id: '25' } } } }), '25'); assert.equal(openingTeam({}), null); assert.equal(openingTeam(null), null);
}

// 2c. ESPN's situation block
{
  const A = { team: { id: '28', abbreviation: 'WSH' } }, H = { team: { id: '30', abbreviation: 'JAX' } };
  const sit = (o) => parseSituation({ possession: '28', down: 2, distance: 5, possessionText: 'WSH 35', ...o }, A, H);
  assert.deepEqual(sit({}), { ball: 'away', yte: 65, down: 2, spot: 'WSH 35' });
  assert.equal(sit({ possessionText: 'JAX 3' }).yte, 3); assert.equal(sit({ possessionText: '50' }).yte, 50);
  assert.equal(sit({ possession: '30' }).ball, 'home'); assert.equal(sit({ possession: '30' }).yte, 35, 'spot is read from the offense\'s side');
  assert.equal(sit({ possessionText: undefined, downDistanceText: '2nd & 5 at JAX 12' }).yte, 12);
  assert.equal(sit({ down: -1 }), null, 'kickoff'); assert.equal(sit({ possession: undefined }), null); assert.equal(parseSituation(undefined, A, H), null);
  assert.equal(sit({ possessionText: '' }).yte, 65, 'no spot: an average one');
}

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

// 3b. overtime and the gap between a score and the kickoff
{
  const sitn = (possession, type, scoreValue, spot) => ({ possession, down: 1, possessionText: spot, lastPlay: { type: { text: type }, scoreValue } });
  const ot = (clock, as, hs, asOT, hsOT, situation, period = 5) => {
    const e = ev('9', 'BAL', 'CIN', 'in', period, clock, as, hs), c = e.competitions[0];
    c.competitors[0].team.id = '4'; c.competitors[1].team.id = '33'; c.situation = situation;
    const q = (ots) => [0, 0, 0, 0, ...(period > 4 ? [ots] : [])].map((value) => ({ value }));
    c.competitors[0].linescores = q(hsOT); c.competitors[1].linescores = q(asOT);
    return buildLiveEntries(parseLiveGames(board([e])), []).games[0];
  };
  // real feed, BAL @ CIN week 17: Cincinnati scored first, extra point good, 7:07 left; ESPN still names Cincinnati
  const a = ot(427, 30, 37, 0, 7, sitn('4', 'Extra Point Good', 1));
  assert.equal(a.sit.ball, 'away', 'the team that did not just score gets the ball');
  assert.ok(a.drivesHome > 0.02 && a.drivesHome < 0.35, `leader only plays again after a tie: ${a.drivesHome}`);
  assert.ok(a.drivesAway >= 1 && a.drivesAway < 1.3, `one drive for the team behind: ${a.drivesAway}`);
  assert.equal(a.tiltHome, 0);
  const near = ot(300, 30, 37, 0, 7, sitn('33', 'Rush', 0, 'CIN 5'));
  assert.ok(near.drivesHome > a.drivesHome, 'a tie is likelier with the ball at the 5');
  assert.ok(ot(427, 30, 37, 0, 7, undefined).drivesHome < 0.35, 'no possession data: same rule');
  const first = ot(560, 30, 30, 0, 0, sitn('4', 'Rush', 0, 'CIN 35')), sudden = ot(400, 37, 37, 7, 7, sitn('4', 'Rush', 0, 'CIN 35'));
  assert.ok(first.drivesAway > 0.9 && sudden.drivesAway < 0.75, `${first.drivesAway} ${sudden.drivesAway}: guaranteed a drive at first, not in sudden death`);
  assert.ok(ot(20, 37, 37, 7, 7, sitn('4', 'Rush', 0, 'CIN 35')).drivesAway < 0.1, 'no time left');
  assert.equal(ot(427, 30, 37, 0, 0, sitn('4', 'Extra Point Good', 1), 2).sit.ball, 'away', 'regulation too');
  assert.equal(ot(427, 30, 37, 0, 0, sitn('4', 'Rush', 0, 'CIN 35'), 2).sit.ball, 'home');
  console.log('overtime drives (away, home): behind 7 ' + [a, near, first, sudden].map((g) => `${g.drivesAway.toFixed(2)}, ${g.drivesHome.toFixed(2)}`).join(' | '));
}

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
assert.ok(live.entries.dk[njoku.id].r > 0.9 && live.entries.dk[njoku.id].r < 1); assert.equal(live.entries.dk[njoku.id].on, true);
assert.ok(Math.abs(live.entries.dk[njoku.id].r - live.entries.dk[sfWR.id].r) < 1e-9, 'no possession data: both teams alike');
assert.ok(!(U.players.find((p) => p.team === 'SEA').id in live.entries.dk), 'players in other games are untouched');
assert.ok(Math.abs(live.entries.dk[lacWR.id].gs - 1) < 0.02, 'level score early: no script effect');

// late, LAC up 28-10 on SF: LAC runs, SF throws
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'in', 4, 420, 10, 28)]));
live = buildLiveEntries(games, rows);
assert.ok(live.entries.dk[hampton.id].gs > 1.5 * live.entries.dk[lacWR.id].gs, 'leading RB: holds up better than the receivers'); assert.ok(live.entries.dk[lacWR.id].gs < 0.9, 'leading WR: fewer targets');
assert.ok(live.entries.dk[sfWR.id].gs > 1.08, 'trailing WR: more targets');
{
  const withBall = (id) => { const e = ev('1', 'SF', 'LAC', 'in', 4, 420, 10, 28); const c = e.competitions[0]; c.competitors[0].team.id = '24'; c.competitors[1].team.id = '25'; c.situation = { possession: id, down: 1, possessionText: 'SF 30' }; return buildLiveEntries(parseLiveGames(board([e])), rows); };
  const sf = withBall('25'), lac = withBall('24');
  assert.ok(sf.entries.dk[sfWR.id].r > lac.entries.dk[sfWR.id].r && lac.entries.dk[lacWR.id].r > sf.entries.dk[lacWR.id].r, 'possession moves both teams');
  assert.ok(sf.games[0].drivesAway > sf.games[0].drivesHome, 'drives left shown for the card');
}
assert.equal(buildLiveEntries(games, rows, { strength: 0 }).entries.dk[lacWR.id].gs, 1, 'strength 0 switches the script effect off');
// only the score counts, not who was favoured: that is already in the projections. A favourite down 1 entering the 4th throws barely more.
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'in', 4, 900, 23, 24)]));
{ const e = buildLiveEntries(games, rows).entries.dk, sf = e[sfWR.id].gs, lac = e[lacWR.id].gs;
  assert.ok(sf > 1 && sf < 1.07 && lac < 1 && lac > 0.93, `one-point game: small script effect (${sf}, ${lac})`); }
// a finished game with posted stats: nothing left to play
games = parseLiveGames(board([ev('1', 'SF', 'LAC', 'post', 4, 0, 20, 27, 'STATUS_FINAL')]));
live = buildLiveEntries(games, [...rows, { player_id: sfWR.id, stats: { rec: 5, rec_yd: 60 } }]);
assert.ok(live.entries.dk[njoku.id].r <= 0.001 && live.entries.dk[sfWR.id].r <= 0.001, 'final: sliver left'); assert.equal(live.entries.dk[njoku.id].on, false);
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
// 8. the opening team is asked for once per game, a failure is harmless, and it feeds the halftime projection
{
  const now = Date.parse('2026-12-20T19:30:00Z');
  const g = (id, period, clock, name = 'X') => ({ id, date: new Date(now - 3600000).toISOString(), status: { clock, displayClock: '', period, type: { name, state: 'in', completed: false } },
    competitions: [{ competitors: [{ homeAway: 'home', score: '7', team: { id: '24', abbreviation: 'LAC' } }, { homeAway: 'away', score: '7', team: { id: '25', abbreviation: 'SF' } }] }] });
  let sums = 0, fail = true, events = [g('k1', 2, 0, 'STATUS_HALFTIME')];
  globalThis.fetch = async (url) => { const u = String(url); if (u.includes('/summary?event=')) { sums++; if (fail) throw new Error('down'); return { ok: true, json: async () => ({ drives: { previous: [{ team: { id: '25' }, start: { period: { number: 1 } } }] } }) }; }
    return { ok: true, json: async () => (u.includes('espn.com') ? { week: { number: U.meta.week }, events } : []) }; };
  let s = await fetchLive({ now });
  assert.equal(sums, 1); assert.equal(s.games[0].kick2, null); assert.equal(s.games[0].drivesAway, s.games[0].drivesHome, 'summary down: teams alike');
  fail = false; s = await fetchLive({ now });
  assert.equal(sums, 2, 'asked again after a failure'); assert.equal(s.games[0].kick2, 'LAC');
  const d = s.games[0].drivesHome - s.games[0].drivesAway; assert.ok(Math.abs(d - 0.48) < 1e-9, `halftime: SF opened, so LAC has about half a drive more (${d})`);
  assert.ok(s.entries.dk[lacWR.id].r > s.entries.dk[sfWR.id].r);
  await fetchLive({ now }); assert.equal(sums, 2, 'remembered');
  events = [g('k1', 3, 900)]; s = await fetchLive({ now }); assert.ok(s.entries.dk[lacWR.id].r > s.entries.dk[sfWR.id].r, 'waiting for the second-half kickoff');
  events = [g('k2', 3, 500)]; await fetchLive({ now }); assert.equal(sums, 2, 'second half: not needed');
}
console.log('standings + polling checks passed');
