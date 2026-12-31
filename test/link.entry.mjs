// Tests for linking DraftKings and Underdog: both sites must be simulated on the same NFL weeks.
import assert from 'node:assert/strict';
import { U, buildPodsData, engineSettings } from '../src/lab/labData.js';
import { linkIds, combineSites } from '../src/lab/link.js';
import { simulate } from '../src/sim/engine.js';

const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg || ''} ${a} vs ${b}`);
const corr = (x, y) => { const n = Math.min(x.length, y.length); let a = 0, b = 0; for (let i = 0; i < n; i++) { a += x[i]; b += y[i]; } a /= n; b /= n; let xy = 0, xx = 0, yy = 0; for (let i = 0; i < n; i++) { xy += (x[i] - a) * (y[i] - b); xx += (x[i] - a) ** 2; yy += (y[i] - b) ** 2; } return xy / Math.sqrt(xx * yy); };

// 12 teams from the best players of the week; the first is yours. Underdog drops some players and adds others.
const top = (pos, n) => U.players.filter((p) => p.pos === pos && p.p > 0).sort((a, b) => b.mean - a.mean).slice(0, n).map((p) => p.id);
const pool = { QB: top('QB', 26), RB: top('RB', 62), WR: top('WR', 86), TE: top('TE', 26) }, need = { QB: 2, RB: 5, WR: 7, TE: 2 };
const roster = (t, shift) => Object.keys(need).flatMap((q) => Array.from({ length: need[q] }, (_, i) => pool[q][t + 12 * i + (i === need[q] - 1 ? shift : 0)]));
const pod = (fmt, shift) => [{ key: fmt + ':p', format: fmt, contest: 'C', contestShort: 'C', podNo: 1, size: 12, k: 1, lineup: 'standard', payouts: [1000, 500, 200],
  teams: Array.from({ length: 12 }, (_, t) => ({ id: 't' + t, user: 'u' + t, mine: t === 0, players: roster(t, shift) })) }];
const pods = { dk: pod('dk', 0), ud: pod('ud', 1) };
const link = linkIds(pods);
const SET = { pPlay: {}, mean: {}, actual: {}, actualUD: {}, params: { n: 12000, corrScale: 1, volScale: 1 } };
const run = (fmt, set, lk, extra = {}) => simulate(buildPodsData(pods[fmt], fmt, set, { groupByContest: true, link: lk }), engineSettings(fmt, set, { light: true, samples: true, ...extra }));

assert.equal(linkIds({ dk: pods.dk, ud: [] }), null, 'one site: nothing to link');
assert.ok(link.length > new Set(pods.dk[0].teams.flatMap((t) => t.players)).size, 'the test has players on only one site');

// the same player luck on both sites, whatever is uncertain or already final; players with a score on one site only must not break it
const starter = pods.dk[0].teams[0].players, rb = starter[2], wr = starter[7], other = pods.dk[0].teams[5].players;
const cases = {
  plain: SET,
  'uncertain players': { ...SET, pPlay: { [rb]: 0.5, [other[3]]: 0.4 } },
  'locked scores': { ...SET, actual: { [wr]: 14, [other[2]]: 0.4 }, actualUD: { [wr]: 11, [other[2]]: 0 } },
};
for (const [name, set] of Object.entries(cases)) {
  const a = run('dk', set, link), b = run('ud', set, link);
  const linked = corr(a.samples.pay, b.samples.pay), apart = corr(run('dk', set, null).samples.pay, run('ud', set, null, { seed: 99 }).samples.pay);
  assert.ok(linked > 0.6, `${name}: nearly the same team on both sites wins together (${linked.toFixed(2)})`);
  assert.ok(Math.abs(apart) < 0.05, `${name}: unlinked runs do not (${apart.toFixed(2)})`);
  console.log(`${name}: payout correlation between sites ${linked.toFixed(2)} linked, ${apart.toFixed(2)} not linked`);
}

// linking must not change what each site says on its own, beyond simulation noise
const L = { dk: run('dk', SET, link), ud: run('ud', SET, link) };
for (const f of ['dk', 'ud']) {
  const solo = run(f, SET, null, { n: 40000, seed: 5 });
  solo.teams.forEach((t, i) => { near(L[f].teams[i].mean, t.mean, 1.2, f + ' average score'); near(L[f].teams[i].ev, t.ev, 25, f + ' EV'); });
  const own = new Set(pods[f][0].teams.flatMap((t) => t.players));
  assert.ok(L[f].portfolio.lev.length === own.size && L[f].portfolio.lev.every((e) => own.has(e.id)), 'leverage lists only the players on this site');
}

// combining: week by week, with different numbers of weeks
const c = combineSites(L.dk, L.ud);
near(c.ev, L.dk.portfolio.ev + L.ud.portfolio.ev, 1e-9, 'EV adds up'); near(c.pay.ev, c.ev, 1e-9);
let win = 0, best = 0; for (let s = 0; s < c.N; s++) { win += L.dk.samples.win[s] || L.ud.samples.win[s] ? 1 : 0; best = Math.max(best, L.dk.samples.pay[s] + L.ud.samples.pay[s]); }
near(c.pWinAny, win / c.N, 1e-12); near(c.pay.max, best, 1e-9);
assert.ok(c.pWinAny < 1 - (1 - L.dk.portfolio.pWinAny) * (1 - L.ud.portfolio.pWinAny) - 0.02, 'wins overlap, so a win somewhere is less likely than if the sites were independent');
const short = run('ud', SET, link, { n: 5000 });
assert.deepEqual([...short.samples.pay], [...L.ud.samples.pay.slice(0, 5000)], 'fewer weeks = the same first weeks'); assert.equal(combineSites(L.dk, short).N, 5000);
assert.equal(combineSites(L.dk, null), null);
assert.equal(combineSites(L.dk, { ...L.ud, portfolio: { ...L.ud.portfolio, money: false } }), null, 'no payouts: nothing to add up');
assert.equal(simulate(buildPodsData(pods.dk, 'dk', SET), engineSettings('dk', SET, { light: true, n: 500 })).samples, null, 'samples only on request');
console.log('linked sites ok');
