// Tests for final-score locking: scoring, kickoff grouping, check schedule, and the check flow (mocked network).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { dkPoints, udPoints, parseScoreboard, groupGames, nextCheckAt, runLiveCheck, emptyState, actualMaps,
  CHECK_AFTER_KICKOFF_H, POLL_MINUTES, SETTLE_MINUTES, STATS_RETRY_MINUTES } from '../src/data/live.js';
import { U, engineSettings } from '../src/lab/labData.js';

const read = (f) => JSON.parse(fs.readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8'));
const board = read('espn_scoreboard.json');
board.week = { number: U.meta.week };   // a recorded scoreboard (kickoff times and all): only its week number follows the app's data
const stats = read('sleeper_stats_sample.json');
const H = 3600000, M = 60000;

// 1. scoring matches Sleeper's own totals (their default scoring: full PPR, fumbles lost -2, no yardage bonuses)
{
  const n_ = (x) => Number(x) || 0;
  let n = 0, bad = 0;
  for (const r of stats) {
    const st = r.stats; if (st.pts_ppr === undefined) continue;
    n++;
    const bonuses = 3 * (n_(st.pass_yd) >= 300) + 3 * (n_(st.rush_yd) >= 100) + 3 * (n_(st.rec_yd) >= 100);
    const ok = Math.abs(dkPoints(st) - bonuses - n_(st.fum_lost) - st.pts_ppr) <= 0.05    // DK = Sleeper PPR + 1 per fumble lost + bonuses
      && Math.abs(udPoints(st) - st.pts_half_ppr) <= 0.05;                                 // UD = Sleeper half PPR exactly
    if (!ok) bad++;
  }
  assert.ok(n > 80, 'enough sample rows'); assert.ok(bad <= 2, `scoring matches Sleeper totals (${bad} of ${n} differ)`);
  assert.equal(dkPoints({ pass_yd: 310, pass_td: 2 }), 0.04 * 310 + 8 + 3, '300-yard passing bonus');
  assert.equal(dkPoints({ rec: 8, rec_yd: 100, rec_td: 1 }), 8 + 10 + 6 + 3, '100-yard receiving bonus + full PPR');
  assert.equal(dkPoints({ rush_yd: 99 }), 9.9, 'no bonus at 99');
  assert.equal(udPoints({ rec: 8, rec_yd: 100, rec_td: 1, fum_lost: 1 }), 4 + 10 + 6 - 2, 'UD: half PPR, no bonus, fumble -2');
}

// 2. scoreboard parsing + grouping
const sb = parseScoreboard(board);
assert.equal(sb.week, U.meta.week); assert.equal(sb.games.length, 16);
assert.ok(sb.games.every((x) => x.state === 'pre' && x.away && x.home && x.start));
assert.ok(!sb.games.some((x) => ['WSH', 'JAC', 'LA'].includes(x.away) || ['WSH', 'JAC', 'LA'].includes(x.home)), 'team abbreviations normalised');
const groups = groupGames(sb.games);
console.log('kickoff groups:', groups.map((g) => `${new Date(g.first).toISOString().slice(5, 16)}Z x${g.ids.length}`).join(' | '));
assert.equal(groups.length, 7); // Thu, Sat, Sat night, Sun 1pm (8 games), Sun late (3 games), Sun night, Mon night
const sun1 = groups.find((g) => g.ids.length === 8); assert.ok(sun1, "the eight 1:00 ET games form one group"); assert.equal(groups.find((g) => g.ids.length === 3).ids.length, 3, "the three late games form one group");

// 3. schedule
const emptyAt = (now) => nextCheckAt(emptyState(U.meta.season, U.meta.week), now);
assert.equal(emptyAt(5), 5, 'no schedule yet -> check immediately');
const mkState = (over = {}) => { const s = emptyState(U.meta.season, U.meta.week); sb.games.forEach((x) => { s.games[x.id] = { ...x, ...(over[x.id] || {}) }; }); return s; };
const thu = groups[0], sat = groups[1];
{
  const s = mkState();
  assert.equal(nextCheckAt(s, thu.first - 2 * H), thu.last + CHECK_AFTER_KICKOFF_H * H, 'first look 4h after the last kickoff of the earliest group');
  s.checkedAt = thu.last + 4 * H + 1 * M;                                   // overdue and just polled
  assert.equal(nextCheckAt(s, thu.last + 4 * H + 2 * M), s.checkedAt + POLL_MINUTES * M, 'overdue group polled every 10 min');
  const t = thu.ids[0];
  const s2 = mkState({ [t]: { state: 'post', finalSeenAt: thu.last + 3.2 * H, pulled: true } });
  s2.checkedAt = thu.last + 3.2 * H;
  assert.equal(nextCheckAt(s2, thu.last + 3.3 * H), thu.last + 3.2 * H + SETTLE_MINUTES * M, 'settle re-pull 30 min after the game ended');
  const all = mkState(Object.fromEntries(sb.games.map((x) => [x.id, { state: 'post', finalSeenAt: x.start + 3 * H, pulled: true, settled: true }])));
  assert.equal(nextCheckAt(all, Date.now()), null, 'everything settled -> stop');
}

// 4. full check flow with mocked network
const origFetch = globalThis.fetch;
function mockNetwork(finalIds, rows) {
  globalThis.fetch = async (url) => {
    url = String(url);
    if (url.includes('espn.com')) {
      const b = JSON.parse(JSON.stringify(board));
      b.events.forEach((e) => { if (finalIds.includes(String(e.id))) e.status.type = { state: 'post', completed: true, name: 'STATUS_FINAL' }; });
      return { ok: true, json: async () => b };
    }
    if (url.includes('sleeper.com/stats')) { mockNetwork.statsCalls++; return { ok: true, json: async () => rows }; }
    throw new Error('unexpected url ' + url);
  };
}
mockNetwork.statsCalls = 0;
{
  const g1 = sb.games.find((x) => x.away === 'SF' && x.home === 'LAC');
  const lac = U.players.filter((p) => p.team === 'LAC' || p.team === 'SF');
  assert.ok(lac.length > 10);
  // put real stat rows on two of those players so there is something to pin
  const a = lac.find((p) => p.pos === 'QB' && p.team === 'LAC'), b = lac.find((p) => p.pos === 'WR' && p.team === 'SF');
  const rows = [
    { player_id: a.id, team: 'LAC', stats: { pass_yd: 310, pass_td: 3, pass_int: 1 } },
    { player_id: b.id, team: 'SF', stats: { rec: 5, rec_yd: 104, rec_td: 1 } },
    { player_id: U.players.find((p) => p.team === 'KC').id, team: 'KC', stats: { rec: 9, rec_yd: 130 } },   // in-progress/other game: must be ignored
  ];
  const now0 = g1.start + 4.5 * H;

  mockNetwork([], rows);
  let r = await runLiveCheck(null, { now: now0 });
  assert.equal(r.status, 'checked'); assert.equal(Object.keys(r.state.scores).length, 0); assert.equal(mockNetwork.statsCalls, 0, 'no stats pulled while nothing is final');

  mockNetwork([g1.id], rows);
  r = await runLiveCheck(r.state, { now: now0 + 10 * M });
  assert.equal(r.status, 'pulled'); assert.equal(r.newlyFinal, 1); assert.equal(mockNetwork.statsCalls, 1);
  const sc = r.state.scores;
  assert.equal(sc[a.id][0], 0.04 * 310 + 12 - 1 + 3, 'QB DK points incl. 300-yd bonus'); assert.equal(sc[a.id][1], 0.04 * 310 + 12 - 1, 'QB UD points');
  assert.equal(sc[b.id][0], 5 + 10.4 + 6 + 3, 'WR DK points incl. 100-yd bonus');
  const noLine = lac.find((p) => p.id !== a.id && p.id !== b.id);
  assert.deepEqual(sc[noLine.id], [0, 0], 'player in a final game with no stat line scores 0');
  assert.ok(!(U.players.find((p) => p.team === 'KC').id in sc), 'players in games that are not final are not pinned');
  assert.ok(!r.state.games[g1.id].settled, 'not settled yet');
  const maps = actualMaps(r.state); assert.equal(maps.dk[a.id], sc[a.id][0]); assert.equal(maps.ud[a.id], sc[a.id][1]);

  r = await runLiveCheck(r.state, { now: now0 + 20 * M });       // too soon to settle, nothing new
  assert.equal(r.status, 'checked'); assert.equal(mockNetwork.statsCalls, 1, 'no repeat pull before the settle window');
  r = await runLiveCheck(r.state, { now: now0 + 10 * M + SETTLE_MINUTES * M });
  assert.equal(r.status, 'pulled'); assert.equal(mockNetwork.statsCalls, 2, 'settle re-pull');
  assert.equal(r.state.games[g1.id].settled, true);
  r = await runLiveCheck(r.state, { now: now0 + 2 * H });
  assert.equal(r.status, 'checked'); assert.equal(mockNetwork.statsCalls, 2, 'settled games are not pulled again');
  assert.ok(nextCheckAt(r.state, now0 + 2 * H) > now0 + 2 * H, 'next check is in the future (other games still open)');

  // a different week on the scoreboard is ignored
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ...board, week: { number: U.meta.week + 1 } }) });
  r = await runLiveCheck(null, { now: now0 }); assert.equal(r.status, 'otherweek');
}
// 5. guard: a game ESPN calls final before Sleeper has posted its stats must NOT be pinned (a missing line would read as 0)
{
  const busy = new Set(['LAC', 'SF', 'KC']);
  const g2 = sb.games.find((x) => !busy.has(x.away) && !busy.has(x.home) && U.players.some((p) => p.team === x.away) && U.players.some((p) => p.team === x.home));
  assert.ok(g2, 'found a second game with players on both sides');
  const awayP = U.players.filter((p) => p.team === g2.away), homeP = U.players.filter((p) => p.team === g2.home);
  const now1 = g2.start + 5 * H;

  mockNetwork([g2.id], []);                                              // final per ESPN, Sleeper has nothing yet
  let r = await runLiveCheck(null, { now: now1 });
  assert.equal(r.status, 'waiting'); assert.equal(r.waiting, 1);
  assert.equal(Object.keys(r.state.scores).length, 0, 'nothing pinned while stats are missing');
  assert.ok(!r.state.games[g2.id].pulled); assert.equal(r.state.games[g2.id].waiting, true);
  assert.equal(nextCheckAt(r.state, now1), now1 + STATS_RETRY_MINUTES * M, 'retries every few minutes until stats show up');

  const oneSide = [{ player_id: awayP[0].id, team: g2.away, stats: { rec: 4, rec_yd: 40 } }];
  mockNetwork([g2.id], oneSide);                                         // only one team has rows: still not trusted
  r = await runLiveCheck(r.state, { now: now1 + 5 * M });
  assert.equal(r.status, 'waiting'); assert.equal(Object.keys(r.state.scores).length, 0, 'a half-posted game is not pinned');

  const both = [...oneSide, { player_id: homeP[0].id, team: g2.home, stats: { rush_yd: 55, rush_td: 1 } }];
  mockNetwork([g2.id], both);
  r = await runLiveCheck(r.state, { now: now1 + 10 * M });
  assert.equal(r.status, 'pulled'); assert.equal(r.waiting, 0);
  const g = r.state.games[g2.id];
  assert.equal(g.pulled, true); assert.equal(g.waiting, false); assert.equal(g.readyAt, now1 + 10 * M);
  assert.equal(r.state.scores[awayP[0].id][0], 4 + 4, 'stats that arrived late are pinned');
  const idle = awayP.find((p) => p.id !== awayP[0].id);
  assert.deepEqual(r.state.scores[idle.id], [0, 0], 'once the game is ready a player with no line is a true 0');
  assert.equal(nextCheckAt({ ...r.state, games: { [g2.id]: r.state.games[g2.id] } }, now1 + 11 * M), now1 + 10 * M + SETTLE_MINUTES * M, 'settle window starts when the stats arrived, not when ESPN said final');

  // a response that suddenly drops a locked game must not un-pin it
  mockNetwork([g2.id], []);
  r = await runLiveCheck(r.state, { now: now1 + 10 * M + SETTLE_MINUTES * M });
  assert.equal(r.state.scores[awayP[0].id][0], 8, 'earlier pins survive an empty stats response');
}
// 6. DK / UD override routing into the engine
{
  const p = U.players.find((x) => x.mean > 0 && x.meanUD > 0);
  const st = { params: {}, pPlay: {}, mean: { [p.id]: 20 }, actual: { [p.id]: 9 }, meanUD: {}, actualUD: { [p.id]: 3 } };
  const dk = engineSettings('dk', st), ud = engineSettings('ud', st);
  assert.equal(dk.mean[p.id], 20); assert.equal(dk.actual[p.id], 9, 'DK sims use the DK actual');
  assert.equal(ud.actual[p.id], 3, 'UD sims use the UD actual, not the DK one');
  assert.ok(Math.abs(ud.mean[p.id] - 20 * (p.meanUD / p.mean)) < 1e-9, 'a DK projection override is scaled for UD when there is no UD override');
  const ud2 = engineSettings('ud', { ...st, meanUD: { [p.id]: 7.5 } });
  assert.equal(ud2.mean[p.id], 7.5, 'a UD projection override wins and is not rescaled');
  assert.equal(engineSettings('dk', { ...st, meanUD: { [p.id]: 7.5 } }).mean[p.id], 20, 'a UD override never touches DK sims');
  assert.deepEqual(engineSettings('ud', { params: {}, mean: {}, actual: {} }).actual, {}, 'old saved settings without UD maps still load');
}
globalThis.fetch = origFetch;
console.log('live checks passed');
