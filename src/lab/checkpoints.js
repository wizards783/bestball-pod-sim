// "Checkpoints": the moments worth having a reading for even if nobody was watching: just before the first kickoff, and the end of
// each set of games (a kickoff group: games starting within 45 minutes of each other). For each one that has finished, this works
// out which final scores were known at that moment, so the page can re-simulate the pods with exactly those scores locked.
import { groupGames } from '../data/live.js';

export const DONE_HOURS = 3.25;    // kickoff of a group's last game -> everyone has finished (typical game length)
export const PRE = 'baseline';

// state = the saved final-score state ({ games, scores }); players = [{ id, team }] (the player universe).
// Returns [{ rec, t, fin, pins: { dk, ud } }] in time order, only for checkpoints that are complete: pre-game, then each group
// whose games (and every earlier group's) are final with stats pulled.
export function buildCheckpoints(state, players, now = Date.now()) {
  const games = Object.values((state && state.games) || {}).filter((g) => g && g.start);
  if (!games.length) return [];
  const groups = groupGames(games);
  const groupOf = {};
  groups.forEach((g, gi) => g.ids.forEach((id) => { groupOf[id] = gi; }));
  const teamGroup = {};
  games.forEach((g) => { teamGroup[g.away] = groupOf[g.id]; teamGroup[g.home] = groupOf[g.id]; });
  const teamOf = new Map(players.map((p) => [String(p.id), p.team]));
  const out = [{ rec: PRE, t: groups[0].first - 60000, fin: 0, pins: { dk: {}, ud: {} } }];
  for (let gi = 0; gi < groups.length; gi++) {
    const upTo = games.filter((g) => groupOf[g.id] <= gi);
    if (!upTo.every((g) => g.state === 'post' && g.pulled)) break;           // later checkpoints need this one first
    const dk = {}, ud = {};
    let fin = 0;
    for (const [id, sc] of Object.entries((state && state.scores) || {})) {
      const gp = teamGroup[teamOf.get(String(id))];
      if (gp !== undefined && gp <= gi) { dk[id] = sc[0]; ud[id] = sc[1]; fin++; }
    }
    // clipped to now: a game can finish a little before the typical length, and readings must stay in time order
    out.push({ rec: 'cp:' + gi, t: Math.min(groups[gi].last + DONE_HOURS * 3600000, now - 1000), fin, pins: { dk, ud } });
  }
  return out;
}

// Is there already a reading standing in for this checkpoint? A reconstructed one, or a real one taken after exactly these
// final scores were locked (same locked-player count), or, for pre-game, any reading from before the first kickoff.
export function covered(snaps, cp, firstKick) {
  if (snaps.some((s) => s.rec === cp.rec)) return true;
  if (cp.rec === PRE) return snaps.length > 0 && snaps[0].t <= firstKick;
  return snaps.some((s) => s.fin === cp.fin);
}
