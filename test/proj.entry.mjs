// Tests for the projections-CSV import. Uses real player names from the bundled universe, so no fixture file.
//   npm test -- path/to/projections.csv   also reports how your own file matches
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { parseProjectionsCsv } from '../src/lab/projCsv.js';
import { U, buildPodsData, engineSettings, sigmaDefault } from '../src/lab/labData.js';
import { buildModel, runSim } from '../src/sim/engine.js';

const custom = process.argv.slice(2);
const players = [...U.players].filter((p) => ['QB', 'RB', 'WR', 'TE'].includes(p.pos) && p.mean > 8).sort((a, b) => b.mean - a.mean);
// Two players made out here (a built-in projection is what they'd score if they played, but their availability is 0), so this never depends
// on who is injured in the refreshed data. Mid-range players on different teams, away from the top names picked below.
const outs = [];
for (const p of [...players].reverse()) if (outs.length < 2 && p.p === 1 && ['RB', 'WR'].includes(p.pos) && !outs.some((x) => x.team === p.team)) { p.p = 0; outs.push(p); }
const quest = outs[0];                                               // out by default, but the CSV gives him a projection
const out = outs[1];                                                 // out, and the CSV lists him at 0.0
assert.ok(quest && out, 'two projected players to mark as out');
const A = players.find((p) => p.pos === 'QB' && p.p === 1), B = players.find((p) => p.pos === 'WR' && p.p === 1 && p.team !== A.team);
const C = players.find((p) => p.pos === 'RB' && p.p === 1 && p.id !== quest.id);
const NONE = players.find((p) => p.pos === 'TE' && p.p === 1 && ![A, B, C, quest, out].some((x) => x.id === p.id));   // not in the CSV
const fix = (t) => (t === 'LAR' ? 'LA' : t === 'WAS' ? 'WSH' : t);   // sources that spell teams differently

const csv = [
  'Player,Pos,Team,Opp,DK Proj,FD Proj,Standard Proj,Half PPR Proj,Full PPR Proj,DK Ceiling,FD Ceiling,Slate',
  `${A.name},QB,${fix(A.team)},@XXX,31.5,30,28,29.25,29.25,45,41,Main`,
  `${B.name},WR,${fix(B.team)},XXX,22.4,20,14,18.1,22,35,31,Main`,
  `${C.name},RB,${fix(C.team)},XXX,17.0,15,12,15.0,17.5,30,27.5,Sunday`,
  `${quest.name},${quest.pos},${fix(quest.team)},XXX,19.9,18,13,16.5,19,30,27,Main`,
  `${out.name},${out.pos},${fix(out.team)},XXX,0.0,0,0,0.0,0,0,0,Main`,
  'Some Kicker,K,DAL,XXX,8.0,8,8,8.0,8,12,12,Main',
  'Dallas,DST,DAL,XXX,7.0,7,7,7.0,7,12,12,Main',
  'Nobody Atall,WR,DAL,XXX,12.0,10,8,10.0,12,20,18,Main',
].join('\n');

const imp = parseProjectionsCsv(csv, 'sample.csv');
console.log('columns:', imp.columns, '| counts:', imp.counts);
assert.equal(imp.columns.dk, 'DK Proj'); assert.equal(imp.columns.ud, 'Half PPR Proj');
assert.equal(imp.dk[A.id], 31.5); assert.equal(imp.ud[A.id], 29.25);
assert.equal(imp.dk[B.id], 22.4); assert.equal(imp.ud[B.id], 18.1);
assert.equal(imp.dk[quest.id], 19.9);
assert.ok(!(out.id in imp.dk) && !(out.id in imp.ud), '0.0 projection = no projection');
assert.equal(imp.counts.players, 4); assert.equal(imp.counts.noProj, 1); assert.equal(imp.counts.other, 2); assert.equal(imp.counts.unmatched, 1);
assert.deepEqual(imp.unmatched.map((u) => u.name), ['Nobody Atall']);

assert.equal(imp.columns.dkCeil, 'DK Ceiling'); assert.equal(imp.columns.fdCeil, 'FD Ceiling');
assert.equal(imp.dkCeil[A.id], 45); assert.equal(imp.fdCeil[A.id], 41); assert.equal(imp.fdProj[A.id], 30);
assert.equal(imp.counts.dkCeil, 4); assert.equal(imp.counts.fdCeil, 4);

// column/error handling
assert.throws(() => parseProjectionsCsv('Player,Pos\nFoo,QB\n'), /Couldn't find the columns/);
const dkOnly = parseProjectionsCsv(`Player,Pos,Team,DK Proj\n${A.name},QB,${fix(A.team)},31.5`);
assert.equal(dkOnly.columns.ud, null); assert.equal(Object.keys(dkOnly.ud).length, 0);
const reordered = parseProjectionsCsv(`Half PPR Proj,Slate,Team,DK Proj,Pos,Player\n18.1,Main,${fix(B.team)},22.4,WR,${B.name}`);
assert.equal(reordered.dk[B.id], 22.4); assert.equal(reordered.ud[B.id], 18.1);

// applying it: imported players use the CSV values and are 100% to play; everyone else is untouched
const pod = (ids1, ids2) => ({ key: 'p1', k: 1, lineup: 'std', contest: 'T', contestShort: 'T', podNo: 1, size: 2, fee: 0, prize: 0, teams: [{ id: 'a', user: 'me', mine: true, players: ids1 }, { id: 'b', user: 'rival', players: ids2 }] });
const P = pod([A.id, B.id, quest.id, out.id], [C.id, NONE.id]);
const base = buildPodsData([P], 'dk', { pPlay: {} }, {});
const withDk = buildPodsData([P], 'dk', { pPlay: {}, projImport: imp }, {});
const withUd = buildPodsData([P], 'ud', { pPlay: {}, projImport: imp }, {});
const get = (d, id) => d.players.find((p) => p.id === id);
assert.equal(get(withDk, B.id).mean, 22.4, 'DK pods use the DK column'); assert.equal(get(withUd, B.id).mean, 18.1, 'UD pods use the Half PPR column');
assert.equal(get(withDk, quest.id).p, 1, 'out-by-default player with a projection in the file -> 100%'); assert.equal(quest.p, 0);
assert.match(get(withDk, quest.id).pNote, /uploaded projection/);
assert.equal(get(withDk, out.id).p, 0, 'player listed at 0.0 -> out');
assert.equal(get(withDk, NONE.id).p, 0, 'player not in the CSV is treated as out');
assert.match(get(withDk, NONE.id).pNote, /not in your uploaded projections/);
assert.equal(get(withUd, NONE.id).p, 0);
assert.equal(get(base, NONE.id).p, 1, 'without the file he keeps his built-in availability');
assert.equal(get(base, B.id).mean, B.mean, 'no import = built-in values');
// ceilings reshape the upside (and only for players that have one); the mean is untouched
const noCeil = { dk: imp.dk, ud: imp.ud };
const flat = buildPodsData([P], 'dk', { pPlay: {}, projImport: noCeil }, {});
assert.equal(get(flat, A.id).sigHi, sigmaDefault('QB', 31.5).hi, 'no ceiling columns -> generic by-position upside at the file\'s projection');
assert.equal(get(flat, A.id).sigLo, sigmaDefault('QB', 31.5).lo, 'downside is the generic curve too (nothing carried over from the built-in shape)');
assert.notEqual(get(withDk, A.id).sigHi, A.sigHi, 'DK ceiling reshapes the DraftKings upside');
assert.notEqual(get(withUd, A.id).sigHi, A.sigHi, 'FD ceiling reshapes the Underdog upside');
assert.notEqual(get(withDk, A.id).sigHi, get(withUd, A.id).sigHi, 'DK and Underdog shapes differ (bonus backed out)');
assert.equal(get(withDk, A.id).mean, 31.5, 'ceiling does not move the mean');


// and it moves the sim: pushing the QB/WR projections way up raises team "me" and lowers its rival's odds
const SET = { pPlay: {}, mean: {}, actual: {}, params: { n: 20000, corrScale: 1, volScale: 1 } };
const sim = (d) => runSim(buildModel(d, engineSettings('dk', SET, {}))).teams;
// projections set relative to each player's CURRENT built-in mean, so this holds whatever data the build refreshed to
const up = (pl, d) => `${pl.name},${pl.pos},${fix(pl.team)},${(pl.mean + d).toFixed(1)},${(pl.meanUD + d).toFixed(1)}`;
const bigImp = parseProjectionsCsv(['Player,Pos,Team,DK Proj,Half PPR Proj', up(A, 10), up(B, 8), up(quest, 4)].join('\n'), 'big.csv');
const withBig = buildPodsData([P], 'dk', { pPlay: {}, projImport: bigImp }, {});
const t0 = sim(base), t1 = sim(withBig);
console.log(`team "me" avg: ${t0[0].mean.toFixed(1)} -> ${t1[0].mean.toFixed(1)} | adv ${(t0[0].pAdv * 100).toFixed(1)}% -> ${(t1[0].pAdv * 100).toFixed(1)}%`);
assert.ok(t1[0].mean > t0[0].mean + 2, 'imported (higher) projections raise the team average');

if (custom.length) {
  for (const f of custom) {
    const r = parseProjectionsCsv(fs.readFileSync(f, 'utf8'), f);
    console.log(`\n${f}\n  columns ${JSON.stringify(r.columns)}\n  counts ${JSON.stringify(r.counts)}\n  unmatched: ${r.unmatched.map((u) => `${u.name} (${u.pos} ${u.team})`).join('; ') || 'none'}`);
  }
}
console.log('projection import checks passed');
