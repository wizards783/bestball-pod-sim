// Final-score locking. Once a kickoff window should be over, check whether its games are final and, if so,
// pull the players' actual stat lines and pin each player to his real fantasy score so the simulator only
// has to simulate what is still unplayed. No in-game polling: games are only read once they are final.
//
//   schedule + game status : ESPN public scoreboard (exact kickoff times, final flags)
//   player stat lines      : Sleeper stats endpoint (same player ids as the rest of the app)
import { U } from '../lab/labData.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const sleeperStats = (season, week) => `https://api.sleeper.com/stats/nfl/${season}/${week}?season_type=regular&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=pts_ppr`;
const TEAM_FIX = { WSH: 'WAS', JAC: 'JAX', LA: 'LAR' };

export const CHECK_AFTER_KICKOFF_H = 4;  // first look at a kickoff group this long after its last kickoff
export const POLL_MINUTES = 10;          // then every this often until its games are final
export const SETTLE_MINUTES = 30;        // re-pull once this long after a game ends (stat corrections)
const GROUP_GAP_MIN = 45;                // kickoffs within this of each other form one group
const MIN_GAP_MS = 60 * 1000;            // never run two automatic checks closer than this
const KEY = 'bestball-live-v1';

// ------------------------------------------------------------------ scoring from a stat line
const g = (st, k) => Number(st[k]) || 0;
function baseLine(st) {
  return 0.04 * g(st, 'pass_yd') + 4 * g(st, 'pass_td') - g(st, 'pass_int') + 0.1 * g(st, 'rush_yd') + 6 * g(st, 'rush_td')
    + 0.1 * g(st, 'rec_yd') + 6 * g(st, 'rec_td') + 2 * (g(st, 'pass_2pt') + g(st, 'rush_2pt') + g(st, 'rec_2pt'));
}
// DraftKings: full PPR, fumbles lost -1, +3 at 100 rush / 100 rec / 300 pass yards
export function dkPoints(st) {
  return baseLine(st) + g(st, 'rec') - g(st, 'fum_lost')
    + 3 * (g(st, 'pass_yd') >= 300) + 3 * (g(st, 'rush_yd') >= 100) + 3 * (g(st, 'rec_yd') >= 100);
}
// Underdog: half PPR, fumbles lost -2, no bonuses
export function udPoints(st) {
  return baseLine(st) + 0.5 * g(st, 'rec') - 2 * g(st, 'fum_lost');
}

// ------------------------------------------------------------------ schedule
export function parseScoreboard(json) {
  const events = (json && json.events) || [];
  return {
    week: json && json.week ? json.week.number : null,
    season: json && json.season ? json.season.year : null,
    games: events.map((e) => {
      const comp = (e.competitions || [])[0] || {};
      const side = (ha) => { const c = (comp.competitors || []).find((x) => x.homeAway === ha); const a = c && c.team && c.team.abbreviation; return TEAM_FIX[a] || a; };
      const st = (e.status && e.status.type) || {};
      return { id: String(e.id), away: side('away'), home: side('home'), start: Date.parse(e.date), state: st.completed || st.state === 'post' ? 'post' : st.state === 'in' ? 'in' : 'pre' };
    }).filter((x) => x.away && x.home && x.start),
  };
}

// kickoff groups: games whose kickoffs are within GROUP_GAP_MIN of each other
export function groupGames(games) {
  const sorted = [...games].sort((a, b) => a.start - b.start);
  const groups = [];
  for (const gm of sorted) {
    const cur = groups[groups.length - 1];
    if (cur && gm.start - cur.first <= GROUP_GAP_MIN * 60000) { cur.ids.push(gm.id); cur.last = gm.start; } else groups.push({ first: gm.start, last: gm.start, ids: [gm.id] });
  }
  return groups;
}

// state = { season, week, games: { [id]: { id, away, home, start, state, finalSeenAt, pulled, settled } }, scores, checkedAt, pulledAt }
export const emptyState = (season, week) => ({ season, week, games: {}, scores: {}, checkedAt: 0, pulledAt: 0 });

// When should the next automatic check happen? null = nothing left to wait for.
export function nextCheckAt(state, now = Date.now()) {
  const games = Object.values(state.games || {});
  const open = games.filter((x) => !x.settled);
  if (!games.length) return now;                 // no schedule yet
  if (!open.length) return null;
  const groups = groupGames(games);
  const groupOf = (id) => groups.find((gr) => gr.ids.includes(id));
  let best = Infinity;
  for (const gm of open) {
    let due;
    if (gm.state === 'post') due = (gm.finalSeenAt || now) + (gm.pulled ? SETTLE_MINUTES : 0) * 60000;
    else {
      due = groupOf(gm.id).last + CHECK_AFTER_KICKOFF_H * 3600000;
      if (due <= now) due = Math.max((state.checkedAt || 0) + POLL_MINUTES * 60000, now);   // overdue: poll
    }
    best = Math.min(best, due);
  }
  return Math.max(best, (state.checkedAt || 0) + MIN_GAP_MS);
}

// ------------------------------------------------------------------ one check
async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Pins for every player whose team's game is final. A player with no stat line in a final game scored 0.
export function pinsFor(state, statRows) {
  const finalTeams = new Set();
  Object.values(state.games).forEach((gm) => { if (gm.state === 'post') { finalTeams.add(gm.away); finalTeams.add(gm.home); } });
  const byId = new Map();
  (statRows || []).forEach((r) => { if (r && r.player_id !== undefined && r.stats) byId.set(String(r.player_id), r.stats); });
  const scores = {};
  U.players.forEach((p) => {
    if (!finalTeams.has(p.team)) return;
    const st = byId.get(String(p.id));
    scores[p.id] = st ? [Math.round(dkPoints(st) * 100) / 100, Math.round(udPoints(st) * 100) / 100] : [0, 0];
  });
  return scores;
}

// Returns { state, status, newlyFinal } - status: 'otherweek' | 'idle' | 'checked' | 'pulled'
export async function runLiveCheck(prev, { now = Date.now(), force = false } = {}) {
  const sb = parseScoreboard(await getJson(ESPN));
  if (sb.week !== U.meta.week || (sb.season && String(sb.season) !== String(U.meta.season))) return { state: prev, status: 'otherweek', newlyFinal: 0 };
  const state = (prev && prev.week === sb.week && String(prev.season) === String(U.meta.season)) ? { ...prev, games: { ...prev.games } } : emptyState(U.meta.season, sb.week);
  let newlyFinal = 0;
  for (const gm of sb.games) {
    const old = state.games[gm.id] || {};
    const next = { ...old, ...gm };
    if (gm.state === 'post' && !old.finalSeenAt) { next.finalSeenAt = now; newlyFinal++; }
    state.games[gm.id] = next;
  }
  state.checkedAt = now;
  const finals = Object.values(state.games).filter((x) => x.state === 'post');
  const needPull = finals.some((x) => !x.pulled || (!x.settled && now - x.finalSeenAt >= SETTLE_MINUTES * 60000)) || (force && finals.length);
  if (!needPull) return { state, status: 'checked', newlyFinal };
  const rows = await getJson(sleeperStats(U.meta.season, sb.week));
  state.scores = pinsFor(state, rows);
  state.pulledAt = now;
  finals.forEach((x) => { const gm = state.games[x.id]; gm.pulled = true; if (now - gm.finalSeenAt >= SETTLE_MINUTES * 60000) gm.settled = true; });
  return { state, status: 'pulled', newlyFinal };
}

// ------------------------------------------------------------------ persistence
export function loadLive() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.games && s.scores) return s; } catch { /* none saved */ }
  return null;
}
export function saveLive(state) { try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; } }

// scores -> engine "actual" maps
export function actualMaps(state) {
  const dk = {}, ud = {};
  if (state && state.scores && state.week === U.meta.week) for (const [id, [a, b]] of Object.entries(state.scores)) { dk[id] = a; ud[id] = b; }
  return { dk, ud };
}
export function liveSummary(state) {
  const games = Object.values((state && state.games) || {});
  return { total: games.length, final: games.filter((x) => x.state === 'post').length, inPlay: games.filter((x) => x.state === 'in').length };
}
