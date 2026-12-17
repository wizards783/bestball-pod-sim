// CSV import for DraftKings / Underdog best-ball pod exports.
//  - detects the format from the header row
//  - infers the user's username (the one that appears in every pod)
//  - maps players onto the projection universe (Sleeper id when present, else by name/team/position),
//    anything unmatched becomes an inactive "custom" player
import { getPlayer, customId, norm, resolveName, U } from './labData.js';

// ---------------------------------------------------------------- CSV
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift().map((h) => h.trim());
  return { headers: head, rows: rows.map((r) => { const o = {}; head.forEach((h, i) => { o[h] = r[i] === undefined ? '' : r[i]; }); return o; }) };
}

export function detectFormat(headers) {
  const h = new Set(headers.map((x) => x.toLowerCase()));
  if (h.has('pod_id') && h.has('player_name') && h.has('team_id')) return 'ud';
  if (h.has('contest id') && h.has('entry key') && h.has('player')) return 'dk';
  return null;
}

// ---------------------------------------------------------------- player matching
let byNormFor = null, byNormMap = null;
function byNormIndex() { // rebuilt when the universe is swapped
  if (byNormFor !== U) { byNormMap = new Map(); U.players.forEach((p) => { const k = norm(p.name); if (!byNormMap.has(k)) byNormMap.set(k, []); byNormMap.get(k).push(p); }); byNormFor = U; }
  return byNormMap;
}
const POSITIONS = new Set(['QB', 'RB', 'WR', 'TE']);

export function matchPlayer(name, pos, team, sleeperId) {
  if (sleeperId) { const hit = getPlayer(String(sleeperId)); if (hit && !hit.custom) return { id: hit.id, how: 'id' }; }
  const cands = byNormIndex().get(norm(name));
  if (cands && cands.length) {
    const score = (p) => (team && p.team === team ? 4 : 0) + (pos && POSITIONS.has(pos) && p.pos === pos ? 2 : 0) + p.mean / 1000;
    return { id: [...cands].sort((a, b) => score(b) - score(a))[0].id, how: 'name' };
  }
  // nickname / spelling variants: same surname + same NFL team (+ position) and only one such player
  if (team) {
    const toks = norm(name).split(' ');
    const last = toks[toks.length - 1], first = toks[0];
    const same = U.players.filter((p) => p.team === team && norm(p.name).split(' ').slice(-1)[0] === last && norm(p.name)[0] === first[0] && (!pos || !POSITIONS.has(pos) || p.pos === pos));
    if (same.length === 1) return { id: same[0].id, how: 'alias' };
  }
  const r = resolveName(name);
  if (r.match && r.how !== 'partial' && (!pos || !POSITIONS.has(pos) || r.match.pos === pos) && (!team || !r.match.team || r.match.team === team)) return { id: r.match.id, how: 'fuzzy' };
  return null;
}

function resolver() {
  const cache = new Map();
  const unmatched = new Map();
  const fuzzy = [];
  return {
    resolve(name, pos, team, sleeperId) {
      const key = `${sleeperId || ''}|${name}|${pos}|${team}`;
      if (cache.has(key)) return cache.get(key);
      const m = matchPlayer(name, pos, team, sleeperId);
      let id;
      if (m) { id = m.id; if (m.how === 'fuzzy') fuzzy.push(`${name} → ${getPlayer(id).name}`); }
      else {
        id = customId(name, POSITIONS.has(pos) ? pos : 'WR');
        const u = unmatched.get(id) || { name, pos: POSITIONS.has(pos) ? pos : '?', team: team || '', count: 0 };
        u.count++; unmatched.set(id, u);
      }
      cache.set(key, id);
      return id;
    },
    report() { return { unmatched: [...unmatched.values()].sort((a, b) => b.count - a.count), fuzzy: [...new Set(fuzzy)] }; },
  };
}

// ---------------------------------------------------------------- helpers
export const shortContest = (n) => String(n).replace(/^NFL Best Ball\s+/i, '').replace(/\s*\(Round \d+\)\s*$/i, '').replace(/\s+Round \d+\b/i, '').trim();

// username present in every pod (ties -> most teams; flags ambiguity)
function inferUser(podUsers) {
  // podUsers: Map podKey -> Map(username -> teams)
  const pods = [...podUsers.values()];
  const count = new Map(), teamsN = new Map();
  pods.forEach((m) => m.forEach((n, u) => { count.set(u, (count.get(u) || 0) + 1); teamsN.set(u, (teamsN.get(u) || 0) + n); }));
  const everywhere = [...count.entries()].filter(([, c]) => c === pods.length).map(([u]) => u);
  const pool = everywhere.length ? everywhere : [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1).map(([u]) => u);
  pool.sort((a, b) => teamsN.get(b) - teamsN.get(a));
  return { username: pool[0] || null, candidates: pool, inAll: everywhere.length > 0 };
}

function findCol(headers, re) { return headers.find((h) => re.test(h)) || null; }

// ---------------------------------------------------------------- build pods
// returns { format, username, candidates, pods, report, warnings }
export function importRows(headers, rows, format, fileId) {
  const R = resolver();
  const warnings = [];
  const podMap = new Map(); // podId -> pod
  const podUsers = new Map();
  const ud = format === 'ud';
  const C = ud
    ? { pod: 'pod_id', contest: 'contest', team: 'team_id', user: 'username', player: 'player_name', pos: 'position', nfl: 'nfl_team', sid: 'sleeper_id', k: 'advancing_per_pod', size: 'pod_size', lineup: 'lineup_type', ev: 'expected_advance_rate', fee: 'entry_fee', prize: 'prize_pool' }
    : { pod: 'Contest ID', contest: 'Contest Name', team: 'Entry Key', user: 'Username', player: 'Player', pos: 'Position', nfl: 'NFL Team', sid: null, k: findCol(headers, /advanc/i), size: findCol(headers, /pod.?size|teams.?per/i), lineup: null, ev: null, fee: null, prize: null };
  if (!ud && !C.k) warnings.push('No advance-per-pod column found - assuming 2 advance per pod. Add an "advance_per_pod" column to set this per contest.');

  for (const r of rows) {
    const podId = r[C.pod];
    if (!podId) continue;
    let pod = podMap.get(podId);
    if (!pod) {
      const kRaw = C.k ? Number(r[C.k]) : NaN;
      pod = { key: `${format}:${podId}`, format, id: podId, fileId, contest: r[C.contest], contestShort: shortContest(r[C.contest]), k: Number.isFinite(kRaw) && kRaw > 0 ? kRaw : 2, kAssumed: !(Number.isFinite(kRaw) && kRaw > 0),
        sizeCol: C.size && r[C.size] ? Number(r[C.size]) : null, lineup: ud && String(r[C.lineup]).toLowerCase() === 'superflex' ? 'sf' : 'std',
        fee: C.fee && r[C.fee] !== '' ? Number(r[C.fee]) : null, prize: C.prize && r[C.prize] !== '' ? Number(r[C.prize]) : null, teams: new Map() };
      podMap.set(podId, pod);
      podUsers.set(podId, new Map());
    }
    const tid = r[C.team];
    let t = pod.teams.get(tid);
    if (!t) {
      t = { id: tid, user: r[C.user], players: [], ev: C.ev && r[C.ev] !== '' ? Number(r[C.ev]) : null };
      pod.teams.set(tid, t);
      const pu = podUsers.get(podId); pu.set(t.user, (pu.get(t.user) || 0) + 1);
    }
    const id = R.resolve(r[C.player], r[C.pos], r[C.nfl], C.sid ? r[C.sid] : null);
    if (!t.players.includes(id)) t.players.push(id);
  }

  const who = inferUser(podUsers);
  const counters = new Map();
  const pods = [...podMap.values()].map((p) => {
    const n = (counters.get(p.contest) || 0) + 1; counters.set(p.contest, n);
    const teams = [...p.teams.values()];
    if (p.sizeCol && p.sizeCol !== teams.length) warnings.push(`${p.contestShort} pod ${n}: file says ${p.sizeCol} teams but ${teams.length} have rosters - using ${teams.length}.`);
    const { teams: _t, sizeCol, ...rest } = p;
    return { ...rest, podNo: n, size: teams.length, teams };
  });
  const report = R.report();
  return { format, ...who, pods, report, warnings };
}

// apply (or change) which username is "me"
export function flagMine(pods, username) {
  return pods.map((p) => ({ ...p, teams: p.teams.map((t) => ({ ...t, mine: t.user === username })) }));
}

export function importCsvText(text, fileName, fileId) {
  const { headers, rows } = parseCsv(text);
  const format = detectFormat(headers);
  if (!format) throw new Error(`Couldn't recognise "${fileName}". Expected a DraftKings export (Contest ID, Entry Key, Player…) or an Underdog pods export (pod_id, team_id, player_name…).`);
  const out = importRows(headers, rows, format, fileId);
  out.pods = flagMine(out.pods, out.username);
  out.rowCount = rows.length;
  return out;
}
