// In-game ("live") projections. While games are being played this reads
//   game clock + score : ESPN public scoreboard
//   stats so far       : Sleeper stats endpoint (same ids as the rest of the app; ~4 s cache)
// and turns them into, per player, { off, r, gs, has, e } for the simulator:
//   off = fantasy points scored so far (per format)       r  = share of the game still to play
//   gs  = game-script factor on his remaining workload     has = he has a stat line     e = share already played
// The simulator then draws only the rest of the game (from whichever projections are in use - your uploaded file or
// the built-in ones) with a spread that shrinks as the clock runs down, and adds the points already banked.
import { U, GAMES } from '../lab/labData.js';
import { ESPN, sleeperStats, getJson, TEAM_FIX, dkPoints, udPoints } from './live.js';
import { scriptTilt, scriptFactor, MIN_REMAINING } from '../sim/liveMath.js';

const REG_SECONDS = 3600;
const OT_SECONDS = 600;

// seconds of game clock left. period 1-4 = regulation; 5+ = overtime (counts what is left of that period).
export function remainingSeconds(period, clockSec) {
  const c = Math.max(0, Number(clockSec) || 0);
  if (period >= 5) return Math.min(c, OT_SECONDS);
  return Math.max(0, (4 - Math.max(1, period)) * 900 + Math.min(c, 900));
}

// ESPN scoreboard -> one record per game (any state)
export function parseLiveGames(json) {
  const events = (json && json.events) || [];
  return events.map((e) => {
    const comp = (e.competitions || [])[0] || {};
    const side = (ha) => (comp.competitors || []).find((x) => x.homeAway === ha) || {};
    const abbr = (c) => { const a = c.team && c.team.abbreviation; return TEAM_FIX[a] || a; };
    const away = side('away'), home = side('home');
    const st = e.status || {}, ty = st.type || {};
    const state = ty.completed || ty.state === 'post' ? 'post' : ty.state === 'in' ? 'in' : 'pre';
    const period = Number(st.period) || 0;
    const rem = state === 'post' ? 0 : state === 'pre' ? REG_SECONDS : remainingSeconds(period, st.clock);
    return {
      id: String(e.id), away: abbr(away), home: abbr(home), start: Date.parse(e.date), state, period,
      clock: st.displayClock || '', halftime: ty.name === 'STATUS_HALFTIME', remSec: rem,
      awayScore: Number(away.score) || 0, homeScore: Number(home.score) || 0, detail: ty.shortDetail || '',
    };
  }).filter((x) => x.away && x.home);
}

// Pre-game margin the line expects for a team (positive = favoured), from the spread in the player universe.
function expectedMargin(team, key, gameInfo) {
  const g = gameInfo.find((x) => x.id === key);
  if (!g || g.spread === undefined || g.spread === null) return 0;
  const m = Math.abs(g.spread);
  return g.fav === team ? m : -m;
}

// The heart of it. games = parseLiveGames(...); rows = Sleeper stat rows; strength scales the game-script effect (0 = off).
export function buildLiveEntries(games, rows, { players = U.players, gameInfo = GAMES, strength = 1 } = {}) {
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
    const mk = (team, own, opp) => {
      const diff = own - opp;
      const surprise = diff - expectedMargin(team, key, gameInfo) * (g.period >= 5 ? 0 : 1 - fRem);
      const tilt = g.state === 'post' ? 0 : scriptTilt(surprise, fRem);
      return { team, tilt, diff };
    };
    const away = mk(g.away, g.awayScore, g.homeScore), home = mk(g.home, g.homeScore, g.awayScore);
    gameOf.set(g.away, { g, fRem, side: away }); gameOf.set(g.home, { g, fRem, side: home });
    return { key, state: g.state, period: g.period, clock: g.clock, halftime: g.halftime, detail: g.detail, away: g.away, home: g.home,
      awayScore: g.awayScore, homeScore: g.homeScore, fRem, tiltAway: away.tilt, tiltHome: home.tilt };
  });
  const dk = {}, ud = {};
  for (const p of players) {
    const ctx = gameOf.get(p.team);
    if (!ctx) continue;
    const st = byId.get(String(p.id));
    const r = Math.max(MIN_REMAINING, ctx.fRem);
    const gs = ctx.g.state === 'post' ? 1 : scriptFactor(p.pos, ctx.side.tilt, strength);
    const base = { r, gs: Math.round(gs * 1000) / 1000, has: !!st, e: Math.max(0, Math.min(1, 1 - ctx.fRem)) };
    dk[p.id] = { ...base, off: st ? Math.round(dkPoints(st) * 100) / 100 : 0 };
    ud[p.id] = { ...base, off: st ? Math.round(udPoints(st) * 100) / 100 : 0 };
  }
  return { entries: { dk, ud }, games: summary };
}

// A game that ended this recently can still have stats worth one more read (its last plays, stat corrections). Older finals are
// already locked in by the final-score check, so they never need the stats endpoint again.
export const RECENT_FINAL_HOURS = 5.5;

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
  const rows = await getJson(sleeperStats(U.meta.season, wk));
  const out = buildLiveEntries(games, rows, { strength });
  return { at: now, inPlay, nextStart, overdue, ...out };
}

// how many players the simulator is treating as mid-game
export const liveCount = (snap) => (snap ? Object.values(snap.entries.dk).filter((e) => e.r > MIN_REMAINING * 4).length : 0);
