// In-game ("live") projections. While games are being played this reads
//   clock, score, ball  : ESPN public scoreboard
//   opening kickoff    : ESPN game summary, once per game (whoever did not open the game receives the second-half kickoff)
//   stats so far       : Sleeper stats endpoint (same ids as the rest of the app; ~4 s cache)
// and turns them into, per player, { off, r, gs, has, e } for the simulator:
//   off = fantasy points scored so far (per format)       r  = share of a full game's production still to come (see remainingShare)
//   gs  = game-script factor on his remaining workload     has = he has a stat line     e = share of the clock already played     on = game in progress
// The simulator then draws only the rest of the game (from whichever projections are in use - your uploaded file or
// the built-in ones) with a spread that shrinks as the clock runs down, and adds the points already banked.
import { U } from '../lab/labData.js';
import { ESPN, sleeperStats, getJson, TEAM_FIX, dkPoints, udPoints } from './live.js';
import { scriptTilt, scriptFactor, remainingShare, futureDrives, MIN_REMAINING } from '../sim/liveMath.js';

const REG_SECONDS = 3600;
const OT_SECONDS = 600;

// seconds of game clock left. period 1-4 = regulation; 5+ = overtime (counts what is left of that period).
export function remainingSeconds(period, clockSec) {
  const c = Math.max(0, Number(clockSec) || 0);
  if (period >= 5) return Math.min(c, OT_SECONDS);
  return Math.max(0, (4 - Math.max(1, period)) * 900 + Math.min(c, 900));
}

// Who has the ball and where, from ESPN's `situation` block: { ball: 'away' | 'home', yte: yards to the end zone, down }.
// null when there is no live down (kickoff, extra point, halftime, field missing): the maths then sits halfway between both cases.
export function parseSituation(sit, away, home) {
  const down = Number(sit && sit.down);
  if (!(down >= 1 && down <= 4) || !sit.possession) return null;
  const has = (c) => String((c.team && c.team.id) || c.id || '') === String(sit.possession);
  const side = has(away) ? away : has(home) ? home : null;
  if (!side) return null;
  // Between a score and the kickoff ESPN still names the kicking team, with no spot: the other team is about to get the ball.
  const last = sit.lastPlay || {}, kind = (last.type && last.type.text) || '';
  if (!sit.possessionText && !sit.downDistanceText && (Number(last.scoreValue) > 0 || /extra point|two.?point|conversion/i.test(kind)))
    return { ball: side === away ? 'home' : 'away', yte: 70, down: 1, spot: '' };
  // the spot reads "KC 35" (that team's own 35) or "50"
  const text = sit.possessionText || String(sit.downDistanceText || '').split(' at ')[1] || '';
  const m = /^(?:([A-Z]{2,3})\s+)?(\d{1,2})$/.exec(text.trim());
  let yte = 65;
  if (m) { const yd = Number(m[2]); yte = !m[1] ? 50 : m[1] === side.team.abbreviation ? 100 - yd : yd; }
  return { ball: side === away ? 'away' : 'home', yte: Math.max(1, Math.min(99, yte)), down, spot: m ? text.trim() : '' };
}

// ESPN game summary -> id of the team on the game's first drive, or null while no drive is listed yet.
export function openingTeam(json) {
  const d = (json && json.drives) || {};
  const first = (d.previous || [])[0] || d.current;
  if (!first || !first.team || !first.team.id) return null;
  const q = first.start && first.start.period && first.start.period.number;
  return q === undefined || q === 1 ? String(first.team.id) : null;
}

// ESPN scoreboard -> one record per game (any state)
export function parseLiveGames(json) {
  const events = (json && json.events) || [];
  return events.map((e) => {
    const comp = (e.competitions || [])[0] || {};
    const side = (ha) => (comp.competitors || []).find((x) => x.homeAway === ha) || {};
    const abbr = (c) => { const a = c.team && c.team.abbreviation; return TEAM_FIX[a] || a; };
    const teamId = (c) => String((c.team && c.team.id) || c.id || '');
    const away = side('away'), home = side('home');
    const st = e.status || {}, ty = st.type || {};
    const state = ty.completed || ty.state === 'post' ? 'post' : ty.state === 'in' ? 'in' : 'pre';
    const period = Number(st.period) || 0;
    // overtime: chance a tied game is still on its opening possession. Certain once both teams have scored in it or a second period
    // starts; otherwise read off the clock (a drive takes about 3 minutes).
    const otPts = (c) => (c.linescores || []).slice(4).reduce((s, x) => s + (Number(x.value) || 0), 0);
    const otFirst = period !== 5 || (otPts(away) > 0 && otPts(home) > 0) ? 0 : Math.max(0, Math.min(1, ((Number(st.clock) || 0) - 300) / 240));
    const rem = state === 'post' ? 0 : state === 'pre' ? REG_SECONDS : remainingSeconds(period, st.clock);
    return {
      id: String(e.id), awayId: teamId(away), homeId: teamId(home), away: abbr(away), home: abbr(home), start: Date.parse(e.date), state, period, otFirst,
      clock: st.displayClock || '', halftime: ty.name === 'STATUS_HALFTIME', remSec: rem,
      awayScore: Number(away.score) || 0, homeScore: Number(home.score) || 0, detail: ty.shortDetail || '',
      sit: state === 'in' && ty.name !== 'STATUS_HALFTIME' ? parseSituation(comp.situation, away, home) : null,
    };
  }).filter((x) => x.away && x.home);
}

// The heart of it. games = parseLiveGames(...); rows = Sleeper stat rows; strength scales the game-script effect (0 = off).
export function buildLiveEntries(games, rows, { players = U.players, strength = 1, openers = new Map() } = {}) {
  const byId = new Map();
  const teamsWithRows = new Set();
  const playerTeam = new Map(players.map((p) => [String(p.id), p.team]));
  (rows || []).forEach((r) => {
    if (!r || r.player_id === undefined || !r.stats || !Object.keys(r.stats).length) return;
    byId.set(String(r.player_id), r.stats);
    const t = playerTeam.get(String(r.player_id)) || (r.team && (TEAM_FIX[r.team] || r.team));
    if (t) teamsWithRows.add(t);
  });
  // games we model: in progress, or just finished with stats posted for both teams (otherwise leave them to the
  // final-score lock, which only pins a game once its box score is complete)
  const used = games.filter((g) => g.state === 'in' || (g.state === 'post' && teamsWithRows.has(g.away) && teamsWithRows.has(g.home)));
  const gameOf = new Map();
  const summary = used.map((g) => {
    const key = `${g.away}@${g.home}`;
    const fRem = g.state === 'post' ? 0 : Math.min(1, g.remSec / REG_SECONDS);
    // the team that did not open the game gets the ball after halftime
    const op = openers.get(g.id);
    const kick2 = op && op === g.awayId ? 'home' : op && op === g.homeId ? 'away' : null;
    const mk = (team, own, opp, ha) => {
      const diff = own - opp;
      const tilt = g.state === 'post' || g.period >= 5 ? 0 : scriptTilt(diff, fRem);   // overtime: the score already decides who gets the ball again
      const s = { remSec: g.remSec, period: g.period, margin: diff, ball: g.sit ? g.sit.ball === ha : null, yte: g.sit ? g.sit.yte : 65, down: g.sit ? g.sit.down : 1, kick2: kick2 ? kick2 === ha : undefined, otFirst: g.otFirst };
      if (g.period >= 5 && diff !== 0) s.ball = diff < 0;   // only the team that is behind can still be on, or about to start, a drive
      if (kick2 && !g.sit && g.period === 3 && g.remSec === 1800) s.ball = kick2 === ha;   // about to kick off the second half
      // possessions left, for display: the drives still to start plus the one in progress
      const at = (ball) => futureDrives({ ...s, ball }) + (ball && g.remSec > 0 ? 1 : 0);
      const drives = g.state === 'post' ? 0 : s.ball === null ? (at(true) + at(false)) / 2 : at(s.ball);
      return { team, tilt, diff, s, drives };
    };
    const away = mk(g.away, g.awayScore, g.homeScore, 'away'), home = mk(g.home, g.homeScore, g.awayScore, 'home');
    gameOf.set(g.away, { g, fRem, side: away }); gameOf.set(g.home, { g, fRem, side: home });
    return { key, state: g.state, period: g.period, clock: g.clock, halftime: g.halftime, detail: g.detail, away: g.away, home: g.home,
      awayScore: g.awayScore, homeScore: g.homeScore, fRem, tiltAway: away.tilt, tiltHome: home.tilt,
      sit: g.sit, kick2: kick2 && g.state === 'in' && g.period <= 2 ? g[kick2] : null, drivesAway: away.drives, drivesHome: home.drives };
  });
  const dk = {}, ud = {};
  for (const p of players) {
    const ctx = gameOf.get(p.team);
    if (!ctx) continue;
    const st = byId.get(String(p.id));
    const r = ctx.g.state === 'post' ? MIN_REMAINING : remainingShare(p.pos, ctx.side.s);
    const gs = ctx.g.state === 'post' ? 1 : scriptFactor(p.pos, ctx.side.tilt, strength);
    const base = { r, gs: Math.round(gs * 1000) / 1000, has: !!st, e: Math.max(0, Math.min(1, 1 - ctx.fRem)), on: ctx.g.state === 'in' };
    dk[p.id] = { ...base, off: st ? Math.round(dkPoints(st) * 100) / 100 : 0 };
    ud[p.id] = { ...base, off: st ? Math.round(udPoints(st) * 100) / 100 : 0 };
  }
  return { entries: { dk, ud }, games: summary };
}

// A game that ended this recently can still have stats worth one more read (its last plays, stat corrections). Older finals are
// already locked in by the final-score check, so they never need the stats endpoint again.
export const RECENT_FINAL_HOURS = 5.5;

// Who opened each game, remembered for the session. Asked for only during a first half (or before the second-half kickoff) and only until
// known, so it is about one extra request per game. A slow or failed answer is skipped and asked for again on the next poll.
const SUMMARY = ESPN.split('/scoreboard')[0] + '/summary?event=';
const openers = new Map();
async function learnOpeners(games) {
  const need = games.filter((g) => g.state === 'in' && g.remSec >= 1800 && g.period <= 3 && g.awayId && g.homeId && !openers.has(g.id));
  await Promise.all(need.map(async (g) => {
    let timer;
    try {
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), 6000); });
      const id = openingTeam(await Promise.race([getJson(SUMMARY + g.id), late]));
      if (id) openers.set(g.id, id);
    } catch (e) { /* not known: both teams are treated alike */ } finally { clearTimeout(timer); }
  }));
  return openers;
}

// One poll. Returns { at, inPlay, entries, games, nextStart, overdue }.
//   nextStart = kickoff (ms) of the next game not yet started;  overdue = a game is past its kickoff time but ESPN has not flipped it to "in" yet.
// The stats endpoint (Sleeper) is only called while a game is in progress or just ended. Otherwise only ESPN's scoreboard is read.
export async function fetchLive({ strength = 1, now = Date.now() } = {}) {
  const json = await getJson(ESPN);
  const wk = json && json.week ? json.week.number : null;
  const empty = { at: now, inPlay: 0, entries: { dk: {}, ud: {} }, games: [], nextStart: null, overdue: false };
  if (wk !== U.meta.week) return empty;
  const games = parseLiveGames(json);
  const inPlay = games.filter((g) => g.state === 'in').length;
  const upcoming = games.filter((g) => g.state === 'pre' && g.start > now).map((g) => g.start).sort((a, b) => a - b);
  const nextStart = upcoming.length ? upcoming[0] : null;
  const overdue = games.some((g) => g.state === 'pre' && g.start <= now);
  const needStats = inPlay > 0 || games.some((g) => g.state === 'post' && now - g.start < RECENT_FINAL_HOURS * 3600000);
  if (!needStats) return { ...empty, nextStart, overdue };
  const [rows, opened] = await Promise.all([getJson(sleeperStats(U.meta.season, wk)), learnOpeners(games)]);
  const out = buildLiveEntries(games, rows, { strength, openers: opened });
  return { at: now, inPlay, nextStart, overdue, ...out };
}

// how many players the simulator is treating as mid-game
export const liveCount = (snap) => (snap ? Object.values(snap.entries.dk).filter((e) => e.on).length : 0);
