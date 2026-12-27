import React, { Fragment, useMemo, useState } from 'react';
import { FORMATS, U, engineSettings, getPlayer, meanFor, playerView } from '../lab/labData.js';
import { bestBallLineup, bestBallPoints } from '../lab/standings.js';
import { lastWeek } from '../lab/nearMiss.js';
import { num, ordinal } from '../util.js';

const POS = ['QB', 'RB', 'WR', 'TE'];
const isScore = (a) => a !== undefined && a !== null && a !== '' && !Number.isNaN(Number(a));

// Your teams that just missed advancing last week, ranked by what they are scoring (or projected to score) this week.
export default function NearMiss({ nm, simSettings, podsByFmt, port, ui, setUi }) {
  const { state, busy, error, runs, running, onFiles, removeFile } = nm;
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(null);
  const wk = U.meta.week, prev = lastWeek();
  const { maxMiss, sort } = ui;
  const x = Number(maxMiss);
  const limit = maxMiss !== '' && Number.isFinite(x) && x >= 0 ? x : 0;
  const fmts = ['dk', 'ud'].filter((f) => state.files.some((y) => y.format === f));
  const fmt = fmts.includes(ui.fmt) ? ui.fmt : fmts[0];
  const take = (list) => { if (list && list.length && !busy) onFiles(Array.from(list)); };

  // one player this week: points so far, whether he is done, and his expected final score
  const playerNow = useMemo(() => {
    if (!fmt) return null;
    const es = engineSettings(fmt, simSettings);
    return (id) => {
      const p = playerView(id, fmt, simSettings) || getPlayer(id) || { name: id, pos: '', team: '', p: 0 };
      if (isScore(es.actual[id])) { const v = Number(es.actual[id]); return { id, p, pos: p.pos, final: true, now: v, pts: v, out: false }; }
      const lv = es.live[id], off = lv ? lv.off : 0, out = !(p.p > 0.02);
      const mean = es.mean[id] !== undefined ? es.mean[id] : meanFor(p, fmt);
      return { id, p, pos: p.pos, final: false, live: !!lv, now: off, out, pts: out ? off : off + mean * (lv ? lv.r * lv.gs : 1) };
    };
  }, [fmt, simSettings]);

  const all = useMemo(() => (!fmt ? [] : state.teams.filter((t) => t.fmt === fmt).map((t) => {
    const roster = t.players.map(playerNow);
    const run = runs[fmt];
    const proj = run && run.mean[t.key] !== undefined ? run.mean[t.key] : null;
    return { ...t, roster, label: `${t.contestShort} · pod ${t.podNo}${t.nth ? ` · team ${t.nth}` : ''}`,
      cur: bestBallPoints(roster.map((r) => ({ pos: r.pos, pts: r.now })), t.lineup === 'sf'), proj, left: roster.filter((r) => POS.includes(r.pos) && !r.final && !r.out).length };
  })), [state.teams, fmt, playerNow, runs]);

  const rows = useMemo(() => {
    const f = all.filter((r) => r.miss <= limit);
    const byProj = [...f].sort((a, b) => (b.proj ?? b.cur) - (a.proj ?? a.cur));
    const place = new Map(byProj.map((r, i) => [r.key, i + 1]));
    const val = (r) => (sort.key === 'label' ? r.label : r[sort.key] ?? -1);
    return f.map((r) => ({ ...r, place: place.get(r.key) })).sort((a, b) => { const p = val(a), q = val(b); return (typeof p === 'string' ? p.localeCompare(q, undefined, { numeric: true }) : p - q) * sort.dir || a.place - b.place; });
  }, [all, limit, sort]);

  const done = rows.length > 0 && rows.every((r) => r.left === 0);
  const top = rows.find((r) => r.place === 1);
  // your best team still alive on this site, for comparison
  const alive = useMemo(() => {
    const res = fmt && port[fmt] && port[fmt].result, pods = fmt ? podsByFmt[fmt] : [];
    if (!res || res.teams.length !== pods.reduce((s, p) => s + p.teams.length, 0)) return null;
    let i = 0, best = null, n = 0;
    pods.forEach((p) => p.teams.forEach((t) => { const r = res.teams[i++]; if (t.mine) { n++; if (!best || r.mean > best.mean) best = { mean: r.mean, label: `${p.contestShort} · pod ${p.podNo}` }; } }));
    return best && { ...best, n };
  }, [fmt, port, podsByFmt]);

  const th = (key, label, cls = '', title) => (
    <th className={'sortable ' + cls} title={title} onClick={() => setUi((s) => ({ ...s, sort: { key, dir: s.sort.key === key ? -s.sort.dir : (key === 'label' || key === 'miss' || key === 'left' ? 1 : -1) } }))}
      aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );

  return (
    <div className="grid">
      <div className="card">
        <h2>Near misses from week {prev}</h2>
        <div className="cap">
          Upload your week {prev} pod exports to see which teams that barely missed advancing would be scoring the most in week {wk}. Week {prev} is re-scored from the real box scores, so exports downloaded before kickoff work.
          Files are read in this browser and never uploaded; only your eliminated teams are remembered.
        </div>
        <label className={'drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
          <input type="file" accept=".csv,text/csv" multiple disabled={busy} style={{ display: 'none' }} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
          <b>{busy ? `Scoring week ${prev}…` : `Choose week ${prev} CSV file(s)`}</b> <span className="muted">or drop them here</span>
          <div className="tiny" style={{ marginTop: 4 }}>One DraftKings and/or one Underdog export. A new file replaces the last one from the same site. DraftKings files need the advance_per_pod column.</div>
        </label>
        {error && <div className="note" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        {state.files.length > 0 && (
          <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
            {state.files.map((f) => (
              <div key={f.id} className="filecard">
                <span className="pill fmt">{FORMATS[f.format].short}</span>
                <div>
                  <div><b>{f.name}</b></div>
                  <div className="meta">{f.pods} pods · you are <b>{f.username}</b> · {f.advanced} of your {f.mine} teams advanced, {f.mine - f.advanced} missed</div>
                  {f.warnings.map((w) => <div key={w} className="tiny"><b>Warning:</b> {w}</div>)}
                </div>
                <button className="btn" onClick={() => removeFile(f.id)}>Remove</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {fmt && (
        <div className="card">
          <div className="controls" style={{ marginTop: 0 }}>
            {fmts.length > 1 && <div className="seg" role="group" aria-label="Site">{fmts.map((f) => <button key={f} aria-pressed={fmt === f} onClick={() => setUi((s) => ({ ...s, fmt: f }))}>{FORMATS[f].name}</button>)}</div>}
            <label>Missed by at most <input type="number" min="0" step="1" value={maxMiss} onChange={(e) => setUi((s) => ({ ...s, maxMiss: e.target.value }))} /> points</label>
            <span className="tiny">{rows.length} of {all.length} eliminated teams{running ? ' · simulating…' : ''}</span>
          </div>

          {top && (
            <div className="kpis" style={{ marginTop: 12 }}>
              <div className="kpi"><div className="l">{done ? 'Highest score' : 'Highest projected'} this week</div><div className="v">{num(top.proj ?? (done ? top.cur : null))}</div><div className="d">{top.label}, missed by {num(top.miss, 2)}</div></div>
              {alive && <div className="kpi"><div className="l">Your best team still alive</div><div className="v">{num(alive.mean)}</div><div className="d">{alive.label}</div></div>}
            </div>
          )}

          <div className="cap">
            <b>Projected</b> = average simulated week {wk} best-ball score: final scores are locked in, and games in progress and still to come are simulated. Click a team to see its players.
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr>
                <th className="num">#</th>
                {th('label', 'Team')}
                {th('proj', done ? `Week ${wk} score` : 'Projected', 'num')}
                {th('cur', 'Points so far', 'num')}
                {th('left', 'Left', 'num', 'Players still to finish')}
                {th('miss', 'Missed by', 'num', `Last advancing score in the pod minus yours, week ${prev}`)}
                {th('score', `Week ${prev} score`, 'num')}
                <th className="num">Week {prev} place</th>
              </tr></thead>
              <tbody>{rows.map((r) => (
                <Fragment key={r.key}>
                  <tr className={'clickable' + (open === r.key ? ' sel' : '')} onClick={() => setOpen(open === r.key ? null : r.key)}>
                    <td className="num">{r.place}</td>
                    <td><button type="button" className="linkbtn" aria-expanded={open === r.key}>{r.label}</button>{r.lineup === 'sf' ? <> <span className="pill" title="One extra starter, so its scores run higher">superflex</span></> : null}</td>
                    <td className="num"><b>{r.proj === null ? '…' : num(r.proj)}</b></td>
                    <td className="num">{num(r.cur)}</td>
                    <td className="num">{r.left}</td>
                    <td className="num">{num(r.miss, 2)}</td>
                    <td className="num">{num(r.score, 2)} <span className="tiny">cut {num(r.cut, 2)}</span></td>
                    <td className="num">{ordinal(r.rank)} <span className="tiny">of {r.size}, {r.k === 1 ? 'winner' : `top ${r.k}`}</span></td>
                  </tr>
                  {open === r.key && <tr><td /><td colSpan={7}><Roster r={r} /></td></tr>}
                </Fragment>
              ))}</tbody>
            </table>
            {!rows.length && <div className="muted" style={{ padding: 12 }}>No {FORMATS[fmt].name} team missed by {limit} points or less. Raise the limit to see more.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// the roster, best expected lineup first
function Roster({ r }) {
  const slots = bestBallLineup(r.roster, r.lineup === 'sf').filter((s) => s.item);
  const used = new Set(slots.map((s) => s.item.id));
  const bench = r.roster.filter((x) => !used.has(x.id)).sort((a, b) => b.pts - a.pts);
  const line = (x, slot) => (
    <tr key={x.id} className={slot ? '' : 'pending'}>
      <td className="tiny">{slot || 'Bench'}</td>
      <td><span className={'pill pos-' + x.pos}>{x.pos}</span> {x.p.name} <span className="tiny">{x.p.team}</span></td>
      <td className="num">{num(x.pts)}</td>
      <td className="tiny">{x.final ? 'final' : x.out ? 'out' : x.live ? `${num(x.now)} so far` : 'projected'}</td>
    </tr>
  );
  return (
    <table className="tbl" style={{ maxWidth: 460 }}>
      <thead><tr><th>Slot</th><th>Player</th><th className="num">Points</th><th>Status</th></tr></thead>
      <tbody>{slots.map((s) => line(s.item, s.slot))}{bench.map((x) => line(x, null))}</tbody>
    </table>
  );
}
