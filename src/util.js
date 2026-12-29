export const pct = (x, d = 1) => (x === null || x === undefined ? '–' : (x * 100).toFixed(d) + '%');
export const pp = (x, d = 1) => (x === null || x === undefined ? '–' : (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(d));
export const num = (x, d = 1) => (x === null || x === undefined ? '–' : Number(x).toFixed(d));

// Fixed colour slot per fantasy team (colour follows the entity, never its rank). "Me" is slot 1.
// Pods can have up to 12 teams but there are only 6 categorical hues: with more than 6 teams, you keep slot 1
// and everyone else shares a neutral grey (names carry the identity).
export function teamSlots(teams) {
  const order = [...teams].sort((a, b) => (b.isMe ? 1 : 0) - (a.isMe ? 1 : 0));
  const m = {};
  order.forEach((t, i) => { m[t.name] = teams.length > 6 && i > 0 ? 'n' : i + 1; });
  return m;
}
export const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
// wording for "advance": k = number advancing from the pod
export const advVerb = (k) => (k === 1 ? 'win the pod' : `finish top ${k}`);
export const advShort = (k) => (k === 1 ? 'win' : `top ${k}`);
export const cutName = (k) => (k === 1 ? 'Winning' : ordinal(k) + '-place');
// "your" for the user's own team, "Name's" for the others
export const poss = (t) => (t.isMe ? 'your' : `${t.name}'s`);
export const Poss = (t) => (t.isMe ? 'Your' : `${t.name}'s`);
export const colorVar = (slot) => (slot === 'n' ? 'var(--text-tertiary)' : `var(--series-${slot})`);

// Kick-off slot, used for "when are my points decided" analysis.
export const SLOTS = ['Thu night', 'Fri', 'Sat', 'Sun 1:00', 'Sun 4:00', 'Sun night', 'Mon night'];
export function slotOfGame(g) {
  if (!g) return null;
  if (g.day === 'Thu') return 'Thu night';
  if (g.day === 'Fri') return 'Fri';
  if (g.day === 'Sat') return 'Sat';
  if (g.day === 'Mon') return 'Mon night';
  if (g.day === 'Sun') {
    if (g.time.startsWith('1:00')) return 'Sun 1:00';
    if (g.time.startsWith('4')) return 'Sun 4:00';
    return 'Sun night';
  }
  return null;
}

export function isDefault(settings) {
  const p = settings.params || {};
  return !Object.keys(settings.pPlay || {}).length && !Object.keys(settings.mean || {}).length &&
    !Object.keys(settings.actual || {}).length && !Object.keys(settings.meanUD || {}).length && !Object.keys(settings.actualUD || {}).length &&
    p.corrScale === 1 && p.volScale === 1;
}
// mean / actual are DraftKings points; meanUD / actualUD are Underdog points (Underdog-only overrides)
export const DEFAULT_SETTINGS = { pPlay: {}, mean: {}, actual: {}, meanUD: {}, actualUD: {}, params: { n: 60000, portN: 20000, corrScale: 1, volScale: 1 } };

// quantile of a cumulative distribution held as histogram bins
export function smooth(arr) {
  const k = [1, 2, 3, 2, 1];
  const out = new Array(arr.length).fill(0);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, w = 0;
    for (let j = -2; j <= 2; j++) { const v = arr[i + j]; if (v !== undefined) { s += v * k[j + 2]; w += k[j + 2]; } }
    out[i] = s / w;
  }
  return out;
}

// ---------------------------------------------------------------- dollars
// $12.34 under $100, whole dollars above
export const money = (x) => {
  if (x === null || x === undefined || Number.isNaN(x)) return '–';
  const a = Math.abs(x), whole = a >= 99.995 || Math.abs(a - Math.round(a)) < 0.005;
  return (x < 0 ? '−' : '') + '$' + a.toLocaleString('en-US', whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const moneyD = (x) => (x === null || x === undefined ? '–' : (x >= 0 ? '+' : '') + money(x));   // signed change
export const moneyK = (x) => { const f = (v) => String(Number(v.toPrecision(3))); return x >= 1e6 ? `$${f(x / 1e6)}M` : x >= 1000 ? `$${f(x / 1000)}K` : `$${f(x)}`; };   // axis labels
export const placeRange = (t) => (t.from === t.to ? ordinal(t.from) : `${ordinal(t.from)}–${ordinal(t.to)}`);
// Teams worth showing when a field is too big to list: the best by EV plus yours, always including the flagged one.
export function topTeams(teams, limit, value = (t) => t.ev) {
  if (teams.length <= limit) return teams;
  const top = new Set([...teams].sort((a, b) => value(b) - value(a)).slice(0, limit));
  return teams.filter((t) => top.has(t) || t.isMe || t.mine);
}
export const BIG_FIELD = 24;
export function niceMoneyTicks(max) {
  if (!(max > 0)) return [0];
  const raw = max / 5, p = 10 ** Math.floor(Math.log10(raw)), step = p * [1, 2, 5, 10].find((m) => m * p >= raw * 0.999);
  const out = []; for (let v = 0; v <= max * 1.0001; v += step) out.push(v);
  return out;
}
