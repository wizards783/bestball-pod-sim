// Ceiling fitting: the fitted shape must reproduce the projection (mean) and the ceiling (mean of the top 25%).
//   npm test -- path/to/projections.csv   also validates the Underdog bonus adjustment against your file
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { sigHiForCeiling, sigHiFromFdCeiling, topQuartileBonus, expectedBonus } from '../src/lab/shape.js';
import { meanRatio } from '../src/sim/engine.js';
import { parseCsv } from '../src/lab/importCsv.js';
import { U } from '../src/lab/labData.js';

// seeded normal stream so the test is deterministic
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return (seed + 0.5) / 4294967296; };
const normal = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
function simulate(mean, sLo, sHi, n = 400000) {
  const med = mean / meanRatio(sLo, sHi);
  const xs = new Float64Array(n);
  for (let i = 0; i < n; i++) { const z = normal(); xs[i] = med * Math.exp((z < 0 ? sLo : sHi) * z); }
  xs.sort();
  let top = 0; const from = Math.floor(n * 0.75);
  for (let i = from; i < n; i++) top += xs[i];
  return { mean: xs.reduce((a, b) => a + b, 0) / n, top25: top / (n - from) };
}

// 1. the fitted sHi reproduces mean and ceiling
for (const [mean, ceil, sLo] of [[8, 19, 1.0], [15, 29, 0.7], [22, 38, 0.55], [12, 20, 0.9], [5, 14, 1.1]]) {
  const sHi = sigHiForCeiling(mean, ceil, sLo);
  assert.ok(sHi > 0.2 && sHi < 1.5, `sHi in range for mean ${mean} ceiling ${ceil}`);
  const s = simulate(mean, sLo, sHi);
  assert.ok(Math.abs(s.mean / mean - 1) < 0.02, `mean ${mean} reproduced (${s.mean.toFixed(2)})`);
  assert.ok(Math.abs(s.top25 / ceil - 1) < 0.02, `ceiling ${ceil} reproduced (${s.top25.toFixed(2)})`);
}
assert.equal(sigHiForCeiling(10, 10.1, 0.8), null, 'a ceiling barely above the mean is not usable');
assert.equal(sigHiForCeiling(0, 20, 0.8), null);
assert.ok(sigHiForCeiling(10, 18, 0.8) < sigHiForCeiling(10, 26, 0.8), 'higher ceiling -> fatter upside');

// 2. Underdog: removing the FanDuel bonus lowers the ceiling and the upside; bigger for positions that earn bonuses
const qb = sigHiFromFdCeiling('QB', 20, 33, 0.5), te = sigHiFromFdCeiling('TE', 8, 17, 1.0);
const qbNo = sigHiForCeiling(20, 33, 0.5), teNo = sigHiForCeiling(8, 17, 1.0);
console.log(`QB: FD ceiling 33 -> UD ceiling ${qb.udCeiling.toFixed(1)} (sHi ${qb.sHi.toFixed(3)} vs ${qbNo.toFixed(3)} with no adjustment)`);
console.log(`TE: FD ceiling 17 -> UD ceiling ${te.udCeiling.toFixed(1)} (sHi ${te.sHi.toFixed(3)} vs ${teNo.toFixed(3)} with no adjustment)`);
assert.ok(qb.udCeiling < 33 - 0.5 && qb.sHi < qbNo, 'QB bonus removed');
assert.ok(te.udCeiling > 17 - 0.5, 'TE rarely earns a bonus, so little is removed');
const s = simulate(20, 0.5, qb.sHi); assert.ok(Math.abs(s.top25 / qb.udCeiling - 1) < 0.02, 'UD shape hits the bonus-free ceiling');
{ // a source that expects a much bigger bonus (QB, 3 pts) than the calibrated curve removes more from the ceiling
  const small = sigHiFromFdCeiling('QB', 24, 36, 0.5, 0.4), big = sigHiFromFdCeiling('QB', 24, 36, 0.5, 2.5), zero = sigHiFromFdCeiling('QB', 24, 36, 0.5, 0);
  assert.ok(zero.udCeiling > small.udCeiling && small.udCeiling > big.udCeiling, 'larger expected bonus -> more removed');
  assert.ok(Math.abs(zero.udCeiling - 36) < 1e-9, 'no expected bonus -> nothing removed');
}
assert.ok(topQuartileBonus('WR', 14, 0.9, 0.6) > topQuartileBonus('TE', 14, 0.9, 0.6), 'WRs earn more bonus in big games than TEs');

// 3. validation against a real projections file: model-implied expected bonus vs (FD proj - Half PPR proj)
for (const f of process.argv.slice(2)) {
  const { rows } = parseCsv(fs.readFileSync(f, 'utf8'));
  const by = new Map(U.players.map((p) => [p.name.toLowerCase().replace(/[^a-z ]/g, '') + '|' + p.team, p]));
  const acc = {};
  let fitted = 0, skipped = 0;
  for (const r of rows) {
    const pos = r.Pos; if (!['QB', 'RB', 'WR', 'TE'].includes(pos)) continue;
    const team = ({ LA: 'LAR', JAC: 'JAX', WSH: 'WAS' })[r.Team] || r.Team;
    const p = by.get(r.Player.toLowerCase().replace(/[^a-z ]/g, '') + '|' + team);
    const half = parseFloat(r['Half PPR Proj']), fdp = parseFloat(r['FD Proj']), fdc = parseFloat(r['FD Ceiling']), dkp = parseFloat(r['DK Proj']), dkc = parseFloat(r['DK Ceiling']);
    if (!p || !(half > 2)) { skipped++; continue; }
    const fit = sigHiFromFdCeiling(pos, half, fdc, p.sigLo, fdp - half);
    if (!fit) { skipped++; continue; }
    fitted++;
    const a = (acc[pos] = acc[pos] || { n: 0, csvB: 0, modelB: 0, fdc: 0, udc: 0, sHiUd: 0, sHiBuiltin: 0, sHiDk: 0 });
    a.n++; a.csvB += fdp - half; a.modelB += expectedBonus(pos, half, p.sigLo, fit.sHi); a.fdc += fdc; a.udc += fit.udCeiling; a.sHiUd += fit.sHi; a.sHiBuiltin += p.sigHi;
    const d = sigHiForCeiling(dkp, dkc, p.sigLo); a.sHiDk += d === null ? p.sigHi : d;
  }
  console.log(`\n${f}: fitted ${fitted}, skipped ${skipped}`);
  for (const [pos, a] of Object.entries(acc)) {
    console.log(`  ${pos} n=${a.n}: expected bonus  CSV (FD-Half) ${(a.csvB / a.n).toFixed(2)}  vs  model ${(a.modelB / a.n).toFixed(2)} | avg ceiling FD ${(a.fdc / a.n).toFixed(1)} -> UD ${(a.udc / a.n).toFixed(1)} | avg sHi built-in ${(a.sHiBuiltin / a.n).toFixed(2)}, from DK ceiling ${(a.sHiDk / a.n).toFixed(2)}, from FD ceiling ${(a.sHiUd / a.n).toFixed(2)}`);
  }
}
console.log('ceiling shape checks passed');
