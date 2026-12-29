// Tests for payout structures: parsing, the CSV column, and expected / median payouts from the simulator.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parsePayouts, formatPayouts, tiersOf, payAt, payoutStats } from '../src/lab/payouts.js';
import { importCsvText } from '../src/lab/importCsv.js';
import { buildPodsData, engineSettings } from '../src/lab/labData.js';
import { simulate, DETAIL_SIZE } from '../src/sim/engine.js';

const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg || ''} ${a} vs ${b}`);
{
  assert.deepEqual(parsePayouts('1=5000;2=2500;3-5=1000').pays, [5000, 2500, 1000, 1000, 1000]);
  assert.deepEqual(parsePayouts('1st: $5,000 | 2nd: 2500.50\n3rd-4th: $10').pays, [5000, 2500.5, 10, 10]);
  assert.equal(parsePayouts('').pays, null); assert.equal(parsePayouts('').error, null);
  for (const bad of ['abc', '1=', '3-2=5', '1=5;1=4', '1=5;2=9', '0=5', '1=5;4=1']) assert.ok(parsePayouts(bad).error, bad);
  assert.equal(formatPayouts([5000, 2500, 1000, 1000]), '1=5000; 2=2500; 3-4=1000');
  assert.deepEqual(tiersOf([9, 4, 4], 5), [{ from: 1, to: 1, pay: 9 }, { from: 2, to: 3, pay: 4 }, { from: 4, to: 5, pay: 0 }]);
  assert.equal(payAt([9, 5, 1], 1, 2), 7); assert.equal(payAt([9, 5, 1], 3), 1); assert.equal(payAt([9], 4), 0);
  const st = payoutStats([0, 0, 10, 100, 1000, 890]);
  near(st.ev, 2000 / 6, 1e-9); assert.equal(st.med, 10); near(st.pZero, 1 / 3, 1e-12);
  near(st.bins.reduce((s, b) => s + b.p, 0), 2 / 3, 1e-12, 'bins + zero = everything'); assert.ok(st.log);
  near(st.bins.reduce((s, b) => s + b.p * (b.avg || 0), 0), st.ev, 1e-9, 'bins average to the EV');
  const flat = payoutStats([50, 50, 50]); assert.equal(flat.med, 50); near(flat.bins.reduce((s, b) => s + b.p, 0), 1, 1e-12);
  assert.equal(payoutStats([0, 0]).bins.length, 0);
  console.log('payout parsing and distributions ok');
}

// the extension's week 17 CSV: payouts on each team's first row only, no advance column
const read = (f) => fs.readFileSync(new URL('./fixtures/' + f, import.meta.url), 'utf8');
const dk = read('dk_sample.csv').replace(/^\ufeff/, '').trimEnd().split(/\r?\n/);
const PAY = { 1: '1=5000;2=1000;3-4=250', 2: '1=300;2-4=20' };
const seen = new Set(), order = [];
const toWeek17 = (withPay) => { seen.clear(); return [dk[0].replace('advance_per_pod', withPay ? 'pod_size,payouts' : 'pod_size'), ...dk.slice(1).map((l) => {
  const c = l.split(','); c.pop(); const id = c[0]; if (!order.includes(id)) order.push(id);
  const first = !seen.has(c[3]); seen.add(c[3]);
  const row = c.concat(order.indexOf(id) ? '4' : '6'); if (withPay) row.push(first ? PAY[order.indexOf(id) + 1] : ''); return row.join(',');
})].join('\r\n'); };
const SET = { pPlay: {}, mean: {}, actual: {}, params: { n: 8000, corrScale: 1, volScale: 1 } };
const withArr = (pods) => pods.map((p) => ({ ...p, payouts: parsePayouts(p.payouts).pays || [] }));
{
  const imp = importCsvText('\ufeff' + toWeek17(true), 'w17.csv', 'f');
  assert.equal(imp.format, 'dk'); assert.equal(imp.username, 'you_user'); assert.deepEqual(imp.warnings, []);
  assert.deepEqual(imp.pods.map((p) => [p.payouts, p.size, p.k, p.fieldSize]), [[PAY[1], 6, 1, 6], [PAY[2], 4, 1, 4]]);
  const pods = withArr(imp.pods);
  const data = buildPodsData(pods, 'dk', SET, { groupByContest: true });
  const r = simulate(data, engineSettings('dk', SET, { light: true }));
  const total = [6500, 360];
  pods.forEach((p, i) => {
    const ts = r.teams.filter((t) => t.pod === i);
    near(ts.reduce((s, t) => s + t.ev, 0), total[i], 1e-6, 'every simulated week hands out the whole prize pool');
    ts.forEach((t) => { near(t.ev, t.rankDist.reduce((s, v, k) => s + v * (pods[i].payouts[k] || 0), 0), 1e-9, 'EV = sum of finish chance x payout'); near(t.evBase, total[i] / p.size, 1e-9); assert.ok(t.loPay <= t.medPay && t.medPay <= t.hiPay); });
  });
  const mine = r.teams.filter((t) => t.mine), pf = r.portfolio;
  near(pf.ev, mine.reduce((s, t) => s + t.ev, 0), 1e-9); near(pf.pay.ev, pf.ev, 0.01, 'distribution mean = EV');
  near(pf.groups.reduce((s, g) => s + g.pay.ev, 0), pf.ev, 0.01, 'contests add up');
  mine.forEach((t) => { near(t.payDist.reduce((s, d) => s + d.p, 0), 1, 1e-9); near(t.payDist.reduce((s, d) => s + d.p * d.pay, 0), t.ev, 1e-9); });
  pf.lev.forEach((e) => { if (e.adv.every((v) => v !== null)) near(e.cnt.reduce((s, c, b) => s + c * e.adv[b], 0), pf.ev, 1e-6, 'swings average to the EV'); });
  // full detail
  const me = pods[0].teams.find((t) => t.mine);
  const one = simulate(buildPodsData([pods[0]], 'dk', SET, { selected: me.id }), engineSettings('dk', SET, {}));
  const t = one.teams.find((x) => x.isMe);
  near(t.hist.reduce((s, h, b) => s + (t.payByScore[b] === null ? 0 : h * t.payByScore[b]), 0), t.ev, 1e-3 + 5000 * t.hist.reduce((q, h, b) => q + (t.payByScore[b] === null ? h : 0), 0), 'payout by score averages to the EV (bins with too few weeks are left out)');
  const known = t.payByScore.filter((v) => v !== null); assert.ok(known[known.length - 1] > known[0], 'higher scores win more');
  // no payouts: warned about, worth $0 until they are entered by hand
  const none = importCsvText(toWeek17(false).replace(/pod_size/, 'pod_size,payouts').replace(/(\r\n[^\r]+)/g, '$1,'), 'x.csv', 'f');
  assert.equal(none.warnings.filter((w) => /no payouts/.test(w)).length, 2);
  assert.equal(simulate(buildPodsData(withArr(none.pods), 'dk', SET), engineSettings('dk', SET, { light: true })).portfolio.ev, 0);
  // part of the field missing
  const cut = importCsvText(toWeek17(true).replace(/,6,/g, ',60,'), 'x.csv', 'f'); assert.ok(cut.warnings.some((w) => /60 teams but 6/.test(w) && /better than they really are/.test(w)));
  // Underdog files can carry the same column
  const u = read('ud_sample.csv').trimEnd().split(/\r?\n/); const uc = [u[0] + ',payouts', ...u.slice(1).map((l) => l + ',1=900;2=100')].join('\n');
  assert.equal(importCsvText(uc, 'u.csv', 'f').pods[0].payouts, '1=900;2=100');
  console.log('week 17 import and EV ok');
}

// ties split the places they cover, in small pods and in big fields (which rank differently)
for (const size of [6, 60]) {
  const base = importCsvText(toWeek17(true), 'w.csv', 'f').pods[0], src = base.teams;
  const teams = Array.from({ length: size }, (_, i) => ({ ...src[i < 3 ? 0 : i % src.length], id: 't' + i, user: 'u' + i, mine: i === 0 }));
  const pays = Array.from({ length: size }, (_, i) => (i < 3 ? [900, 600, 300][i] : 0));
  const actual = {}; teams.forEach((t) => t.players.forEach((id) => { actual[id] = 1; })); src[0].players.forEach((id) => { actual[id] = 30; });
  const pods = [{ ...base, k: 1, size, teams, payouts: pays }];
  const r = simulate(buildPodsData(pods, 'dk', SET, { selected: 't0' }), engineSettings('dk', { ...SET, actual }, { n: 200 }));
  const tied = teams.filter((t) => t.players === src[0].players).length;
  near(r.teams[0].ev, 1800 / tied, 1e-6, 'tied teams share 1st-3rd');
  near(r.teams.reduce((s, t) => s + t.ev, 0), 1800, 1e-6);
  near(r.teams[0].rankDist.reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.equal(r.leverage[1] === null, size > DETAIL_SIZE, 'detail only for your teams in a big field');
}
console.log('ties ok');

// a big field gives the same answers as the small-pod code path: total payout is conserved and light = full
{
  const base = importCsvText(toWeek17(true), 'w.csv', 'f').pods; const src = base.flatMap((p) => p.teams);
  const all = [...new Set(src.flatMap((t) => t.players))]; let q = 7; const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647;
  const teams = Array.from({ length: 300 }, (_, i) => ({ id: 't' + i, user: 'u' + i, mine: i < 2, players: [...all].sort(() => rnd() - 0.5).slice(0, 20) }));
  const pays = Array.from({ length: 300 }, (_, i) => (i === 0 ? 10000 : i < 10 ? 1000 : i < 100 ? 200 : 45)), sum = pays.reduce((a, b) => a + b, 0);
  const pods = [{ ...base[0], k: 1, size: 300, teams, payouts: pays }], data = buildPodsData(pods, 'dk', SET, { selected: 't0' });
  const t0 = Date.now(); const a = simulate(data, engineSettings('dk', SET, { light: true })), t1 = Date.now(), b = simulate(data, engineSettings('dk', SET, {}));
  near(a.teams.reduce((s, t) => s + t.ev, 0), sum, 1e-4); near(a.teams[0].ev, b.teams[0].ev, 1e-9); near(a.portfolio.pay.ev, a.teams[0].ev + a.teams[1].ev, 0.05);
  assert.equal(a.teams[5].rankDist, null); assert.equal(b.teams[0].rankDist.length, 300);
  console.log(`300-team field ok: 8000 sims, light ${t1 - t0} ms, full ${Date.now() - t1} ms`);
}
{ // the Underdog extension's file: one contest, so only is_my_team says who you are
  const H = 'contest,scoring_week,lineup_type,pod_id,pod_size,advancing_per_pod,payouts,team_id,username,is_my_team,player_name,position,nfl_team';
  const csv = [H, 'Final,17,standard,p1,3,,1=100;2=50,t1,aaa,0,Josh Allen,QB,', 'Final,17,standard,p1,3,,1=100;2=50,t2,bbb,1,Joe Burrow,QB,', 'Final,17,standard,p1,3,,1=100;2=50,t3,ccc,0,Bijan Robinson,RB,'].join('\n');
  const r = importCsvText(csv, 'x.csv', 'f');
  assert.equal(r.username, 'bbb'); assert.deepEqual(r.candidates, ['bbb']); assert.equal(r.pods[0].teams.filter((t) => t.mine).length, 1);
  assert.equal(r.pods[0].payouts, '1=100;2=50'); assert.equal(r.report.unmatched.length, 0);
}
{ // my_username says who you are in both formats, whatever its capitals; a DraftKings file with one contest
  const dk = (me) => ['Contest ID,Contest Name,Contest Key,Entry Key,Username,Player,Position,NFL Team,my_username,pod_size,payouts',
    `F-1,F,1,10,Aaa,Josh Allen,QB,BUF,${me},2,1=9`, `F-1,F,1,11,MyName,Joe Burrow,QB,CIN,${me},2,1=9`].join('\n');
  const a = importCsvText(dk('myname'), 'x.csv', 'f');
  assert.equal(a.username, 'MyName'); assert.deepEqual(a.candidates, ['MyName']); assert.equal(a.pods[0].teams.filter((t) => t.mine).length, 1); assert.equal(a.warnings.length, 0);
  assert.equal(importCsvText(dk(''), 'x.csv', 'f').candidates.length, 2, 'blank: worked out as before');
  const c = importCsvText(dk('someoneelse'), 'x.csv', 'f'); assert.equal(c.candidates.length, 2); assert.ok(c.warnings.some((w) => /none of its teams/.test(w)));
}
{ // final_payouts, both sites
  const dk = (pay, fin) => importCsvText(['Contest ID,Contest Name,Contest Key,Entry Key,Username,Player,Position,NFL Team,my_username,pod_size,payouts,final_payouts',
    `F-1,F,1,10,aa,Josh Allen,QB,BUF,bb,2,${pay},${fin}`, `F-1,F,1,10,aa,James Cook,RB,BUF,bb,2,,`, `F-1,F,1,11,bb,Joe Burrow,QB,CIN,bb,2,${pay},${fin}`].join('\n'), 'x.csv', 'f').pods[0];
  assert.equal(dk('1=9;2=3', '1=9;2=3').payouts, '1=9;2=3'); assert.equal(dk('', '1=9;2=3').payouts, '1=9;2=3', 'final_payouts alone is enough'); assert.equal(dk('1=8;2=3', '').payouts, '1=8;2=3', 'earlier round');
  const ud = (adv, pay, fin) => importCsvText(['contest,pod_id,pod_size,advancing_per_pod,payouts,team_id,username,my_username,player_name,position,nfl_team,final_payouts',
    `D,p,2,${adv},${pay},t1,aa,bb,Josh Allen,QB,BUF,${fin}`, `D,p,2,${adv},${pay},t2,bb,bb,Joe Burrow,QB,CIN,${fin}`].join('\n'), 'x.csv', 'f');
  const f = ud('', '', '1=100;2=40'); assert.equal(f.pods[0].payouts, '1=100;2=40'); assert.equal(f.warnings.length, 0);
  const w16 = ud('1', '', '1=100;2=40'); assert.ok(!w16.pods[0].payouts, 'a semifinal is not scored with the final\'s prizes'); assert.ok(/earlier round/.test(w16.warnings[0]));
  // all the way to EV and median
  const d = buildPodsData([{ ...f.pods[0], payouts: parsePayouts(f.pods[0].payouts).pays }], 'ud', SET), t = simulate(d, engineSettings('ud', SET, { n: 4000 })).teams;
  near(t[0].ev + t[1].ev, 140, 0.01, 'EVs share the whole pool'); assert.ok(t.every((x) => x.medPay === 100 || x.medPay === 40), 'median is one of the prizes');
}
console.log('payout checks passed');
