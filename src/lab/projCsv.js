// Import your own projections from a CSV (stays in this browser; never uploaded anywhere).
//
// Expected columns (case-insensitive, extra columns are ignored; the ceiling columns are optional):
//   Player, Pos, Team   - used to find the player (Team and Pos break ties between players with the same name)
//   "DK Proj"           - DraftKings points            -> used for DraftKings pods
//   "Half PPR Proj"     - half-PPR points              -> used for Underdog pods
//   "DK Ceiling"        - average of the player's top 25% of outcomes, DK scoring   -> shapes his DraftKings upside
//   "FD Ceiling"        - same, FanDuel scoring (half PPR + yardage bonuses)        -> shapes his Underdog upside
//                         (the bonus is backed out, see shape.js; "FD Proj" - "Half PPR Proj" tells us how big it is)
// Every player who ends up with a projection above 0 is treated as 100% to play. Rows with a blank or 0
// projection, and K / DST rows, are ignored. Your hand-typed edits on the Inputs tab still win.
import { parseCsv, matchPlayer } from './importCsv.js';
import { U } from './labData.js';

const KEY = 'bestball-proj-import-v1';
const TEAM_FIX = { LA: 'LAR', JAC: 'JAX', WSH: 'WAS' };
const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);
const hn = (h) => String(h).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const pick = (headers, tests) => { for (const t of tests) { const h = headers.find((x) => t(hn(x))); if (h) return h; } return null; };
const bad = /ceil|floor|own|sal|value|pts per/;

export function parseProjectionsCsv(text, fileName = '') {
  const { headers, rows } = parseCsv(text);
  const nameCol = pick(headers, [(h) => h === 'player', (h) => h === 'name', (h) => h === 'player name']);
  const posCol = pick(headers, [(h) => h === 'pos', (h) => h === 'position']);
  const teamCol = pick(headers, [(h) => h === 'team', (h) => h === 'tm']);
  const dkCol = pick(headers, [(h) => h === 'dk proj', (h) => h === 'dk', (h) => h === 'dk projection', (h) => h === 'dk points', (h) => h === 'dk pts', (h) => h === 'draftkings',
    (h) => h.startsWith('dk ') && /proj|pts|points/.test(h) && !bad.test(h)]);
  const dkCeilCol = pick(headers, [(h) => h === 'dk ceiling', (h) => h.startsWith('dk') && /ceil/.test(h)]);
  const fdCeilCol = pick(headers, [(h) => h === 'fd ceiling', (h) => h.startsWith('fd') && /ceil/.test(h)]);
  const fdCol = pick(headers, [(h) => h === 'fd proj', (h) => h.startsWith('fd') && /proj/.test(h) && !/ceil|floor/.test(h)]);
  const udCol = pick(headers, [(h) => h === 'half ppr proj', (h) => /half/.test(h) && !bad.test(h), (h) => h === 'ud' || h === 'ud proj' || h === 'underdog' || h === 'underdog proj']);
  if (!nameCol || (!dkCol && !udCol)) {
    throw new Error(`Couldn't find the columns I need. Looked for "Player" plus "DK Proj" and/or "Half PPR Proj"; this file has: ${headers.join(', ')}`);
  }
  const dk = {}, ud = {}, dkCeil = {}, fdCeil = {}, fdProj = {};
  const unmatched = [];
  let skillRows = 0, noProj = 0, other = 0;
  for (const r of rows) {
    const name = (r[nameCol] || '').trim();
    if (!name) continue;
    const pos = posCol ? (r[posCol] || '').trim().toUpperCase() : '';
    if (posCol && !SKILL.has(pos)) { other++; continue; }
    skillRows++;
    const num = (c) => { const v = c ? parseFloat(String(r[c]).replace(/[^0-9.\-]/g, '')) : NaN; return Number.isFinite(v) ? v : NaN; };
    const vDk = num(dkCol), vUd = num(udCol);
    if (!(vDk > 0) && !(vUd > 0)) { noProj++; continue; }
    const team = teamCol ? (TEAM_FIX[(r[teamCol] || '').trim().toUpperCase()] || (r[teamCol] || '').trim().toUpperCase()) : '';
    const m = matchPlayer(name, pos, team, null);
    if (!m) { unmatched.push({ name, pos, team }); continue; }
    if (vDk > 0) dk[m.id] = vDk;
    if (vUd > 0) ud[m.id] = vUd;
    const cDk = num(dkCeilCol), cFd = num(fdCeilCol);
    if (cDk > 0) dkCeil[m.id] = cDk;
    if (cFd > 0) fdCeil[m.id] = cFd;
    const vFd = num(fdCol);
    if (vFd > 0) fdProj[m.id] = vFd;
  }
  const ids = new Set([...Object.keys(dk), ...Object.keys(ud)]);
  return {
    fileName, at: Date.now(), week: U.meta.week, dk, ud, dkCeil, fdCeil, fdProj,
    columns: { dk: dkCol, ud: udCol, dkCeil: dkCeilCol, fdCeil: fdCeilCol },
    counts: { rows: skillRows, players: ids.size, dk: Object.keys(dk).length, ud: Object.keys(ud).length, dkCeil: Object.keys(dkCeil).length, fdCeil: Object.keys(fdCeil).length, noProj, other, unmatched: unmatched.length },
    unmatched: unmatched.slice(0, 60),
  };
}

export function loadProjImport() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.dk && s.ud) return s; } catch { /* nothing saved */ }
  return null;
}
export function saveProjImport(s) {
  try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); return true; } catch { return false; }
}

// A projections file is only good for the week it was loaded in (saves from before this check have no week and count as old).
export const projStale = (s) => !!s && s.week !== U.meta.week;
// the maps the simulator needs, from a saved import (older saves have no ceilings); an old week's file is not applied
export const impView = (s) => (s && !projStale(s) ? { dk: s.dk || {}, ud: s.ud || {}, dkCeil: s.dkCeil || {}, fdCeil: s.fdCeil || {}, fdProj: s.fdProj || {} } : null);
