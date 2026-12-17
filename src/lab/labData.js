// Player universe, name matching and engine-input construction for the Team Lab.
import bundled from '../data/universe.json';

// The player universe can be swapped at runtime (see data/refresh.js); everything below reads the live
// bindings, so importers always see the current data.
export let U = bundled;
export let BY_ID = new Map();
export let GAMES = [];
const known = new Map(); // every player seen in any loaded universe, so saved rosters never lose a name
let INDEX = [];
export function setUniverse(u) {
  U = u;
  BY_ID = new Map(u.players.map((p) => [p.id, p]));
  GAMES = u.games;
  u.players.forEach((p) => known.set(p.id, p));
  INDEX = u.players.map((p) => { const key = norm(p.name); return { p, key, toks: key.split(' ') }; });
}

// Players who aren't in the projection universe (cut, suspended, retired...) can still be added as inactive
// roster spots. Their id encodes position + name so they survive a page refresh: x:WR:tyreek hill
const titleCase = (s) => s.trim().replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export const customId = (name, pos) => `x:${pos}:${titleCase(name)}`;
const customCache = new Map();
const droppedCache = new Map();
export function getPlayer(id) {
  const hit = BY_ID.get(id);
  if (hit) return hit;
  if (known.has(id)) { // dropped from the latest projections: keep him on rosters, but inactive
    if (!droppedCache.has(id)) droppedCache.set(id, { ...known.get(id), p: 0, mean: 0, meanUD: 0, baseMean: 0, baseMeanUD: 0, pNote: 'Not in the latest projections - treated as inactive' });
    return droppedCache.get(id);
  }
  if (typeof id !== 'string' || !id.startsWith('x:')) return undefined;
  if (customCache.has(id)) return customCache.get(id);
  const [, pos, ...rest] = id.split(':');
  const p = { id, name: rest.join(':'), pos, team: '', opp: '', game: null, home: false, mean: 0, meanUD: 0, baseMean: 0, baseMeanUD: 0, sigLo: 1, sigHi: 0.8, p: 0, depth: 9, inj: null, custom: true, pNote: 'Not on an NFL roster - added manually, scores 0' };
  customCache.set(id, p);
  return p;
}
export const FORMATS = {
  dk: { key: 'dk', name: 'DraftKings', short: 'DK', rounds: 20, scoring: 'PPR · +3 bonus at 100 rush/rec yds and 300 pass yds', thresholds: [130, 150, 165, 180] },
  ud: { key: 'ud', name: 'Underdog', short: 'UD', rounds: 18, scoring: 'Half PPR · no yardage bonuses', thresholds: [110, 125, 140, 155] },
};
export const meanFor = (p, fmt) => (fmt === 'ud' ? p.meanUD : p.mean);

// ---------------------------------------------------------------- names
export function norm(n) {
  return String(n)
    .toLowerCase()
    .replace(/[.'’`]/g, '')
    .replace(/-/g, ' ')
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 4) return 99;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// live typeahead: every typed token must prefix a name token (or team / position)
export function searchPlayers(q, limit = 8) {
  const toks = norm(q).split(' ').filter(Boolean);
  if (!toks.length) return [];
  const out = [];
  for (const e of INDEX) {
    const hay = e.toks.concat([e.p.team.toLowerCase(), e.p.pos.toLowerCase()]);
    if (toks.every((t) => hay.some((h) => h.startsWith(t)))) {
      const nameStart = e.toks.some((h) => h.startsWith(toks[0])) ? 1 : 0;
      out.push({ p: e.p, nameStart });
    }
  }
  out.sort((a, b) => b.nameStart - a.nameStart || b.p.mean - a.p.mean);
  return out.slice(0, limit).map((o) => o.p);
}

// resolve a pasted name -> {match, how} or {match:null, suggestions}
export function resolveName(text) {
  const clean = String(text).replace(/^\s*\d+[.)\s-]+/, '').replace(/\([^)]*\)/g, '').replace(/\b(QB|RB|WR|TE)\b\s*$/i, '').trim();
  const key = norm(clean);
  if (!key) return { match: null, suggestions: [] };
  const exact = INDEX.filter((e) => e.key === key).sort((a, b) => b.p.mean - a.p.mean);
  if (exact.length) return { match: exact[0].p, how: 'exact' };
  const toks = key.split(' ');
  const pref = INDEX.filter((e) => toks.every((t) => e.toks.some((h) => h.startsWith(t)))).sort((a, b) => b.p.mean - a.p.mean);
  if (pref.length === 1) return { match: pref[0].p, how: 'partial' };
  const scored = INDEX.map((e) => ({ p: e.p, d: lev(key, e.key) })).filter((x) => x.d <= Math.max(2, Math.floor(key.length * 0.2)))
    .sort((a, b) => a.d - b.d || b.p.mean - a.p.mean);
  if (scored.length && (scored.length === 1 || scored[1].d > scored[0].d)) return { match: scored[0].p, how: 'fuzzy' };
  return { match: null, suggestions: (pref.length ? pref : scored.map((s) => s.p)).slice(0, 4) };
}

// ---------------------------------------------------------------- engine input
// pods: normalised pods from the CSV import ({id,k,lineup,teams:[{id,user,mine,players}]}).
// opts.selected: team id to flag as "you" (pod views).  Returns the data object engine.js expects.
export function buildPodsData(pods, fmt, settings, opts = {}) {
  const mk = fmt === 'ud' ? 'meanUD' : 'mean';
  const bk = fmt === 'ud' ? 'baseMeanUD' : 'baseMean';
  const boostAll = fmt === 'ud' ? U.boostUD : U.boostDK;
  const rost = new Set();
  pods.forEach((p) => p.teams.forEach((t) => t.players.forEach((id) => rost.add(id))));
  const owners = new Map();
  const groups = [];
  const groupIdx = new Map();
  const podsOut = pods.map((p) => {
    const seen = new Map();
    let gi = -1;
    if (opts.groupByContest) {
      if (!groupIdx.has(p.contest)) { groupIdx.set(p.contest, groups.length); groups.push({ key: p.contest, label: p.contestShort }); }
      gi = groupIdx.get(p.contest);
    }
    return {
      id: p.key, k: p.k, meta: { contest: p.contest, contestShort: p.contestShort, podNo: p.podNo, size: p.size, k: p.k, lineup: p.lineup, fee: p.fee, prize: p.prize },
      teams: p.teams.map((t) => {
        const c = (seen.get(t.user) || 0) + 1; seen.set(t.user, c);
        const dup = p.teams.filter((x) => x.user === t.user).length > 1;
        const name = dup ? `${t.user} #${c}` : t.user;
        t.players.forEach((id) => { if (!owners.has(id)) owners.set(id, []); owners.get(id).push(name); });
        return { id: t.id, name, mine: !!t.mine, isMe: opts.selected === t.id, players: t.players.map((id) => ({ id })), lineup: p.lineup, group: t.mine ? gi : -1, ev: t.ev };
      }),
    };
  });
  const rec = (p, rostered) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team, game: p.game, opp: p.opp, home: p.home, depth: p.depth, mean: p[mk], baseMean: p[bk], sigLo: p.sigLo, sigHi: p.sigHi, p: p.p, pDefault: p.p, pNote: p.pNote || '', rostered, ownedBy: rostered ? (owners.get(p.id) || []) : [], custom: !!p.custom });
  const players = [...rost].map((id) => rec(getPlayer(id), true));
  const boost = {};
  const ctx = new Set();
  const pOv = settings.pPlay || {};
  for (const [src, tg] of Object.entries(boostAll)) {
    const f = {}; let any = false;
    for (const [d, v] of Object.entries(tg)) if (rost.has(d)) { f[d] = v; any = true; }
    if (!any) continue;
    boost[src] = f;
    if (!rost.has(src)) {
      const sp = BY_ID.get(src);
      const eff = pOv[src] !== undefined ? pOv[src] : sp.p;
      if (sp.p > 0 && (eff < 1 || sp.p < 1)) ctx.add(src);
    }
  }
  ctx.forEach((id) => players.push(rec(BY_ID.get(id), false)));
  return { meta: { format: fmt, built: U.meta.builtAt || U.meta.built }, players, boost, pods: podsOut, groups, games: U.games };
}

// Settings handed to the engine. Mean overrides are entered in DraftKings points; for Underdog they are scaled
// by that player's UD/DK ratio, unless an Underdog-only override (settings.meanUD, already in Underdog points) is set.
// Pinned actual scores are in each format's own points (settings.actual for DraftKings, settings.actualUD for Underdog).
export function engineSettings(fmt, settings, extra = {}) {
  let mean = settings.mean || {};
  if (fmt === 'ud') {
    mean = {};
    for (const [id, v] of Object.entries(settings.mean || {})) { const p = BY_ID.get(id); if (p && p.mean > 0) mean[id] = v * (p.meanUD / p.mean); }
    for (const [id, v] of Object.entries(settings.meanUD || {})) mean[id] = v;
  }
  return { params: { ...settings.params, thresholds: FORMATS[fmt].thresholds, ...extra }, pPlay: settings.pPlay || {}, mean, actual: (fmt === 'dk' ? settings.actual : settings.actualUD) || {} };
}

setUniverse(bundled);
