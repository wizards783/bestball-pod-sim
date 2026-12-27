// Tests for the Near misses tab: re-scoring last week's pods, the miss margin, file checks and this week's simulated score.
import assert from 'node:assert/strict';
import { U, engineSettings } from '../src/lab/labData.js';
import { DEFAULT_SETTINGS } from '../src/util.js';
import { addUpload, emptyNearMiss, findMisses, lastWeek, nearMissData, pointsLookup, readLastWeekCsv } from '../src/lab/nearMiss.js';
import { simulate } from '../src/sim/engine.js';

const qbs = U.players.filter((p) => p.pos === 'QB' && p.p > 0).slice(0, 4);
const row = (p, stats) => ({ player_id: p.id, team: p.team, player: { first_name: 'A', last_name: 'B', position: p.pos }, stats });
const stats = [row(qbs[0], { pass_yd: 250, pass_td: 5 }), row(qbs[1], { pass_yd: 250, pass_td: 3 }), row(qbs[2], { pass_yd: 250, pass_td: 1 }), row(qbs[3], { pass_yd: 250, pass_td: 3 })];   // 30, 22, 14, 22
const pod = (k, mine) => ({ key: 'ud:p' + k, format: 'ud', k, contest: 'C', contestShort: 'C', podNo: 1, size: 4, lineup: 'std', fileId: 'f', teams: qbs.map((q, i) => ({ id: 't' + i, user: 'u' + i, mine: mine.includes(i), players: [q.id] })) });

{
  const r = findMisses([pod(1, [0, 1, 2])], stats, 'ud');
  assert.equal(r.mine, 3); assert.equal(r.advanced, 1);
  assert.deepEqual(r.teams.map((t) => [t.id, t.score, t.cut, t.miss, t.rank]), [['t1', 22, 30, 8, 2], ['t2', 14, 30, 16, 4]]);
  const tie = findMisses([pod(2, [1, 3])], stats, 'ud');
  assert.equal(tie.advanced, 2, 'level with the last advancing score is not a miss');
  console.log('findMisses ok');
}
{
  // someone who has left the projection list still gets the points he scored last week
  const gone = { player_id: 'zz1', player: { first_name: 'Gone', last_name: 'Player Jr.', position: 'WR' }, stats: { rec: 4, rec_yd: 60, rec_td: 1 } };
  assert.equal(pointsLookup([gone], 'ud')('x:WR:Gone Player').pts, 14);
  assert.equal(pointsLookup([gone], 'dk')('x:WR:Gone Player').pts, 16);
  assert.equal(pointsLookup([gone], 'dk')('x:RB:Gone Player').pts, 0);
  console.log('pointsLookup ok');
}
{
  const csv = (week) => ['contest,lineup_type,scoring_week,pod_size,advancing_per_pod,pod_id,team_id,username,player_name,position,nfl_team,sleeper_id',
    ...qbs.map((q, i) => `C,standard,${week},4,1,p1,t${i},u${i},${q.name},QB,${q.team},${q.id}`)].join('\n');
  const cur = { pods: [], files: [{ format: 'ud', username: 'u1' }] };
  const up = readLastWeekCsv(csv(lastWeek()), 'a.csv', 'n1', stats, cur);
  assert.equal(up.file.username, 'u1', "this week's username is used");
  assert.deepEqual(up.teams.map((t) => t.miss), [8]);
  assert.throws(() => readLastWeekCsv(csv(U.meta.week), 'a.csv', 'n1', stats, cur), /is for week/);
  assert.throws(() => readLastWeekCsv(csv(lastWeek()), 'a.csv', 'n1', stats, { ...cur, pods: [{ key: 'ud:p1' }] }), /this week's pods/);
  const s = addUpload(addUpload(emptyNearMiss(), up), readLastWeekCsv(csv(lastWeek()), 'b.csv', 'n2', stats, cur));
  assert.equal(s.files.length, 1); assert.equal(s.teams.length, 1);

  // this week: a final score is taken as is, otherwise the simulated mean is close to the projection
  const run = (set) => simulate(nearMissData(up.teams, 'ud', set), engineSettings('ud', set, { n: 20000, light: true })).teams[0].mean;
  assert.ok(Math.abs(run({ ...DEFAULT_SETTINGS, actualUD: { [qbs[1].id]: 27.5 } }) - 27.5) < 1e-6);
  assert.ok(Math.abs(run(DEFAULT_SETTINGS) - qbs[1].meanUD) < 0.5);
  console.log('readLastWeekCsv + this week ok');
}
