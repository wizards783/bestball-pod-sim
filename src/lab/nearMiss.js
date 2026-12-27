// "Near misses": last week's pods, re-scored from last week's real box scores, to find your teams that just failed to advance.
// The exports are usually downloaded before kickoff (no scores in them), so every team in each pod is scored here with the
// same best-ball rules as the rest of the app; how far you missed = the last advancing score in your pod minus yours.
// Only your own eliminated teams are kept (the full files are big), and only in this browser.
import { U, getPlayer, norm, buildPodsData } from './labData.js';
import { parseCsv, importCsvText, flagMine } from './importCsv.js';
import { bestBallPoints } from './standings.js';
import { dkPoints, udPoints, getJson, sleeperStats } from '../data/live.js';

const KEY = 'bestball-nearmiss-v1';
const round2 = (x) => Math.round(x * 100) / 100;
export const DEFAULT_MISS = 10;
export const lastWeek = () => U.meta.week - 1;
export const emptyNearMiss = () => ({ season: U.meta.season, week: lastWeek(), files: [], teams: [] });

// id -> { pos, pts } for one site. Players no longer in the projection list (custom ids, "x:POS:Name") are found by name.
export function pointsLookup(statRows, fmt) {
  const score = fmt === 'ud' ? udPoints : dkPoints;
  const byId = new Map(), byName = new Map();
  (statRows || []).forEach((r) => {
    if (!r || !r.stats || r.player_id === undefined) return;
    byId.set(String(r.player_id), r.stats);
    const p = r.player;
    if (p && p.last_name) byName.set(`${p.position}|${norm(`${p.first_name} ${p.last_name}`)}`, r.stats);
  });
  return (id) => {
    const p = getPlayer(id) || { pos: '', name: '' };
    const st = byId.get(String(id)) || (p.custom ? byName.get(`${p.pos}|${norm(p.name)}`) : undefined);
    return { pos: p.pos, pts: st ? round2(score(st)) : 0 };
  };
}

// Your teams that did not advance, plus how many did. A team level with the last advancing score counts as advancing.
export function findMisses(pods, statRows, fmt) {
  const look = pointsLookup(statRows, fmt);
  const teams = [];
  let mine = 0, advanced = 0;
  pods.forEach((pod) => {
    const scores = pod.teams.map((t) => round2(bestBallPoints(t.players.map(look), pod.lineup === 'sf')));
    const cut = [...scores].sort((a, b) => b - a)[Math.min(pod.k, scores.length) - 1];
    const mineN = pod.teams.filter((t) => t.mine).length;
    let nth = 0;
    pod.teams.forEach((t, i) => {
      if (!t.mine) return;
      mine++; nth++;
      if (scores[i] >= cut) { advanced++; return; }
      teams.push({ key: `${pod.key}|${t.id}`, podKey: pod.key, fmt, fileId: pod.fileId, contest: pod.contest, contestShort: pod.contestShort, podNo: pod.podNo, nth: mineN > 1 ? nth : 0,
        size: pod.size, k: pod.k, lineup: pod.lineup, id: t.id, players: t.players, score: scores[i], cut, miss: round2(cut - scores[i]), rank: 1 + scores.filter((s) => s > scores[i]).length });
    });
  });
  return { teams, mine, advanced };
}

// One upload -> { file, teams, podKeys }. current = { pods, files } for this week (to spot the wrong file, and to know your username).
export function readLastWeekCsv(text, fileName, fileId, statRows, current = { pods: [], files: [] }) {
  const wk = lastWeek();
  const { rows } = parseCsv(text);
  const weeks = [...new Set(rows.map((r) => r.scoring_week).filter(Boolean))];
  if (weeks.length && !weeks.includes(String(wk))) throw new Error(`${fileName} is for week ${weeks.join(', ')}. This tab needs week ${wk}.`);
  if (weeks.length > 1) throw new Error(`${fileName} mixes weeks ${weeks.join(', ')}. Export week ${wk} on its own.`);
  const out = importCsvText(text, fileName, fileId);
  const now = new Set(current.pods.map((p) => p.key));
  if (out.pods.some((p) => now.has(p.key))) throw new Error(`${fileName} holds this week's pods (they are already on the Portfolio tab). Upload the week ${wk} export here.`);
  // the name you use on this site this week settles any doubt about which teams are yours
  const users = new Set(out.pods.flatMap((p) => p.teams.map((t) => t.user)));
  const known = current.files.filter((f) => f.format === out.format && users.has(f.username)).map((f) => f.username)[0];
  const username = known || out.username;
  const warnings = [...out.warnings];
  if (!known && out.candidates.length > 1) warnings.push(`More than one username is in every pod (${out.candidates.join(', ')}); used ${username}. Upload this week's pods on the Portfolio tab first to settle it.`);
  const found = findMisses(flagMine(out.pods, username), statRows, out.format);
  return {
    file: { id: fileId, name: fileName, format: out.format, at: Date.now(), username, pods: out.pods.length, mine: found.mine, advanced: found.advanced, warnings },
    teams: found.teams, podKeys: out.pods.map((p) => p.key),
  };
}

// Adds an upload; the newest upload of a site replaces that site's earlier one.
export function addUpload(state, up) {
  return {
    ...state,
    files: state.files.filter((f) => f.format !== up.file.format).concat(up.file),
    teams: state.teams.filter((t) => t.fmt !== up.file.format).concat(up.teams),
  };
}

export async function fetchLastWeekStats() {
  const rows = await getJson(sleeperStats(U.meta.season, lastWeek()));
  if (!Array.isArray(rows) || !rows.some((r) => r && r.stats)) throw new Error(`No week ${lastWeek()} stats are available right now. Try again in a minute.`);
  return rows;
}

// This week's simulation input: every eliminated team alone in its own pod, so only its score matters.
export function nearMissData(teams, fmt, settings) {
  return buildPodsData(teams.map((t) => ({ key: t.key, format: fmt, k: 1, contest: t.contest, contestShort: t.contestShort, podNo: t.podNo, size: 1, lineup: t.lineup,
    teams: [{ id: t.id, user: 'me', mine: false, players: t.players }] })), fmt, settings);
}

export function loadNearMiss() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.season === U.meta.season && s.week === lastWeek() && s.files && s.teams) return s; } catch { /* nothing saved */ }
  return emptyNearMiss();
}
export function saveNearMiss(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }
