// Integration test: imports CSV exports, simulates every pod, and checks the invariants.
//   npm test                      -> runs on the synthetic fixtures in test/fixtures
//   npm test -- path/to/a.csv ... -> also prints a structure/timing report for your own exports
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { importCsvText } from '../src/lab/importCsv.js';
import { buildPodsData, engineSettings } from '../src/lab/labData.js';
import { buildModel, runSim } from '../src/sim/engine.js';

const custom = process.argv.slice(2);
const fixtures = ['dk_sample.csv', 'ud_sample.csv'].map((f) => new URL('./fixtures/' + f, import.meta.url));
const SET = { pPlay: {}, mean: {}, actual: {}, params: { n: 6000, corrScale: 1, volScale: 1 } };

function check(file, text, expect) {
  const imp = importCsvText(text, file, 'f1');
  console.log(`\n${file}: ${imp.format.toUpperCase()} | user "${imp.username}" | ${imp.pods.length} pods, ${imp.pods.reduce((s, p) => s + p.teams.length, 0)} teams`);
  imp.pods.forEach((p) => console.log(`  ${p.contestShort} pod ${p.podNo}: size ${p.size}, ${p.k} advance, ${p.lineup}, mine ${p.teams.filter((t) => t.mine).length}`));
  if (imp.report.unmatched.length) console.log('  not in projection list:', imp.report.unmatched.map((u) => u.name).join(', '));
  if (expect) {
    assert.equal(imp.format, expect.format, 'format detected');
    assert.equal(imp.username, 'you_user', 'username inferred');
    assert.equal(imp.pods.length, 2, 'pod count');
    assert.deepEqual(imp.pods.map((p) => p.k), expect.k, 'advance counts read from file');
    assert.deepEqual(imp.pods.map((p) => p.size), expect.size, 'pod sizes');
    assert.equal(imp.pods.every((p) => p.teams.filter((t) => t.mine).length === 1), true, 'one of my teams per pod');
    if (expect.unmatched) assert.equal(imp.report.unmatched.length, expect.unmatched, 'unmatched players');
    if (expect.sf) assert.equal(imp.pods[1].lineup, 'sf', 'superflex detected');
  }

  const fmt = imp.format;
  // all pods at once, light mode
  const data = buildPodsData(imp.pods, fmt, SET, { groupByContest: true });
  const t0 = Date.now();
  const light = runSim(buildModel(data, engineSettings(fmt, SET, { light: true })));
  imp.pods.forEach((p, pi) => {
    const sum = light.teams.filter((t) => t.pod === pi).reduce((s, t) => s + t.pAdv, 0);
    assert.ok(Math.abs(sum - p.k) < 1e-9, `pod ${pi}: advance probabilities sum to ${p.k} (got ${sum})`);
  });
  const pf = light.portfolio;
  assert.ok(Math.abs(pf.hist.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'advancing-count distribution sums to 1');
  assert.ok(Math.abs(pf.exp - light.teams.filter((t) => t.mine).reduce((s, t) => s + t.pAdv, 0)) < 1e-9, 'expected advancers = sum of my pAdv');
  // portfolio leverage: expected advancers given each outcome bin must average back to the portfolio's expected advancers
  let checked = 0;
  pf.lev.forEach((e) => {
    // bins seen fewer than 30 times are not reported (null); they can only account for that much missing mass
    const missing = e.cnt.reduce((acc, c, b) => acc + (e.adv[b] === null ? c : 0), 0);
    const m = e.cnt.reduce((acc, c, b) => acc + (e.adv[b] === null ? 0 : c * e.adv[b]), 0);
    assert.ok(Math.abs(m - pf.exp) <= missing * pf.nTeams + 1e-6, `${e.name}: bins average to the portfolio expectation (${m} vs ${pf.exp})`);
    if (missing < 0.01) checked++;
  });
  assert.ok(checked > 10, 'portfolio leverage has players with all four bins');
  console.log(`  portfolio: ${pf.nTeams} teams, expected to advance ${pf.exp.toFixed(2)} vs baseline ${pf.baseline.toFixed(2)} (${Date.now() - t0} ms, ${light.N} sims)`);

  // single pod, full detail
  const pod = imp.pods.find((p) => p.teams.some((t) => t.mine));
  const me = pod.teams.find((t) => t.mine);
  const one = buildPodsData([pod], fmt, SET, { selected: me.id });
  const full = runSim(buildModel(one, engineSettings(fmt, SET, {})));
  // with one of my teams in the pod, the portfolio leverage is that team's own leverage (same draws, same bins)
  {
    const lightOne = runSim(buildModel(one, engineSettings(fmt, SET, { light: true })));
    const mi = full.teams.findIndex((t) => t.mine);
    let cmp = 0;
    full.leverage[mi].forEach((e, i) => e.p2.forEach((v, b) => {
      const w = lightOne.portfolio.lev[i].adv[b];
      if (v === null || w === null) return;
      assert.ok(Math.abs(v - w) < 1e-9, `${e.name} bin ${b}: portfolio ${w} vs team ${v}`); cmp++;
    }));
    assert.ok(cmp > 20, 'compared enough bins');
  }
  const sum = full.teams.reduce((s, t) => s + t.pAdv, 0);
  assert.ok(Math.abs(sum - pod.k) < 1e-9, 'single pod advance probabilities sum to k');
  assert.equal(full.teams.filter((t) => t.isMe).length, 1, 'exactly one team flagged as you');
  const winSum = full.teams.reduce((s, t) => s + t.pWin, 0);
  assert.ok(Math.abs(winSum - 1) < 1e-9, 'win probabilities sum to 1');
  console.log(`  single pod "${pod.contestShort}": you ${(full.teams.find((t) => t.isMe).pAdv * 100).toFixed(1)}% to advance`);
}

if (custom.length) custom.forEach((f) => check(f, fs.readFileSync(f, 'utf8'), null));
else {
  check('dk_sample.csv', fs.readFileSync(fixtures[0], 'utf8'), { format: 'dk', k: [2, 1], size: [6, 4], unmatched: 1 });
  check('ud_sample.csv', fs.readFileSync(fixtures[1], 'utf8'), { format: 'ud', k: [2, 1], size: [5, 4], sf: true });
  console.log('\nAll checks passed.');
}
