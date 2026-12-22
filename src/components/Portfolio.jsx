import React, { useMemo, useRef, useState } from 'react';
import { FORMATS, U } from '../lab/labData.js';
import { num, pct } from '../util.js';
import { AdvHistChart } from './charts.jsx';

const fmtDate = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function UploadPanel({ store, onFiles, removeFile, setUsername, busy, error, note }) {
  const inp = useRef(null);
  const [over, setOver] = useState(false);
  const empty = store.files.length === 0;
  const take = (list) => { if (list && list.length) onFiles(Array.from(list)); };
  return (
    <div className="card">
      <h2>{empty ? 'Upload your pods' : 'Uploaded files'}</h2>
      <div className="cap">
        Upload the CSV export for your DraftKings and/or Underdog best-ball pods. The format and which username is yours are detected automatically
        (yours is the one that appears in every pod). Advance counts and pod sizes come from the file. Uploads are remembered in this browser; uploading the same pod again replaces it,
        and uploading a new week's pods replaces last week's files.
      </div>
      <label className={'drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
        <input ref={inp} type="file" accept=".csv,text/csv" multiple style={{ display: 'none' }} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        <b>{busy ? 'Reading file…' : 'Choose CSV file(s)'}</b> <span className="muted">or drop them here</span>
        <div className="tiny" style={{ marginTop: 4 }}>DraftKings: Contest ID, Entry Key, Username, Player, … + advance_per_pod · Underdog: pod_id, team_id, username, player_name, …</div>
      </label>
      {error && <div className="note" style={{ marginTop: 10 }}>{error}</div>}
      {note && <div className="tiny" style={{ marginTop: 10 }}>{note}</div>}
      {!empty && store.files.some((f) => f.week !== U.meta.week) && (
        <div className="note" style={{ marginTop: 10 }}>
          The simulator is on <b>Week {U.meta.week}</b>, but {store.files.filter((f) => f.week !== U.meta.week).map((f) => f.name).join(', ')} {store.files.filter((f) => f.week !== U.meta.week).length === 1 ? 'was' : 'were'} uploaded for an earlier week, so the odds below mix this week's projections with last week's pods. Upload this week's CSV(s) to replace {store.files.filter((f) => f.week !== U.meta.week).length === 1 ? 'it' : 'them'}.
        </div>
      )}
      {!empty && (
        <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          {store.files.map((f) => (
            <div key={f.id} className="filecard">
              <span className="pill fmt">{FORMATS[f.format].short}</span>
              <div>
                <div><b>{f.name}</b> <span className="meta">· {FORMATS[f.format].name} · uploaded {fmtDate(f.at)}</span>{f.week !== U.meta.week && <> <span className="pill flag">earlier week</span></>}</div>
                <div className="meta">
                  {f.podCount} pods · {f.teamCount} teams · {f.rowCount.toLocaleString()} rows · you are{' '}
                  {f.candidates.length > 1
                    ? <select value={f.username} onChange={(e) => setUsername(f.id, e.target.value)}>{f.candidates.map((u) => <option key={u}>{u}</option>)}</select>
                    : <b>{f.username}</b>} ({f.mineCount} of your teams{f.inAll ? ', present in every pod' : ''})
                </div>
                {(f.unmatched.length > 0 || f.warnings.length > 0 || f.fuzzy.length > 0) && (
                  <details style={{ marginTop: 4 }}>
                    <summary className="tiny" style={{ cursor: 'pointer' }}>
                      {f.unmatched.length > 0 ? `${f.unmatched.length} players not in the projection list (treated as inactive, 0 pts)` : ''}{f.warnings.length ? ` · ${f.warnings.length} warning(s)` : ''}{f.fuzzy.length ? ` · ${f.fuzzy.length} matched by name variant` : ''}
                    </summary>
                    <div className="tiny" style={{ marginTop: 4, lineHeight: 1.55 }}>
                      {f.unmatched.length > 0 && <div><b>Inactive:</b> {f.unmatched.map((u) => `${u.name} (${u.team || 'no team'}) ×${u.count}`).join('; ')}. These are usually cut, suspended or retired players. If one is actually active, tell me and I'll check the name match.</div>}
                      {f.fuzzy.length > 0 && <div><b>Matched by name variant:</b> {f.fuzzy.join('; ')}</div>}
                      {f.warnings.map((w) => <div key={w}><b>Warning:</b> {w}</div>)}
                    </div>
                  </details>
                )}
              </div>
              <button className="btn" onClick={() => { if (window.confirm(`Remove ${f.name} and its ${f.podCount} pods?`)) removeFile(f.id); }}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Delta({ v, digits = 2 }) {
  if (v === null || v === undefined) return null;
  return <span style={{ color: v >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{v >= 0 ? '+' : '−'}{Math.abs(v).toFixed(digits)}</span>;
}

export default function Portfolio({ store, onFiles, removeFile, setUsername, uploading, uploadError, uploadNote, fmt, setFmt, formatsPresent, port, status, entries, selectTeam, goTo }) {
  const res = port && port.result;
  const pf = res && res.portfolio;
  const [sort, setSort] = useState({ key: 'edge', dir: -1 });
  const [cSort, setCSort] = useState({ key: 'label', dir: 1 });

  const dist = useMemo(() => {
    if (!pf) return null;
    const h = pf.hist;
    let mode = 0; h.forEach((v, i) => { if (v > h[mode]) mode = i; });
    let c = 0, lo = 0, hi = h.length - 1, med = 0, medDone = false;
    const cumArr = h.map((v) => (c += v));
    lo = cumArr.findIndex((v) => v >= 0.10); hi = cumArr.findIndex((v) => v >= 0.90);
    med = cumArr.findIndex((v) => v >= 0.5);
    const sd = Math.sqrt(h.reduce((s, v, i) => s + v * (i - pf.exp) ** 2, 0));
    const sdInd = Math.sqrt(pf.indep.reduce((s, v, i) => s + v * (i - pf.exp) ** 2, 0));
    return { mode, lo, hi, med, sd, sdInd, p0: h[0], atLeastBase: h.reduce((s, v, i) => s + (i >= Math.round(pf.baseline) ? v : 0), 0) };
  }, [pf]);

  const rows = useMemo(() => {
    if (!res) return [];
    const out = [];
    let i = 0;
    entries.forEach((pod) => {
      const myInPod = pod.teams.filter((t) => t.mine).length;
      pod.teams.forEach((t) => {
        const r = res.teams[i++];
        if (!t.mine) return;
        out.push({ pod, team: t, r, label: pod.contestShort, edge: r.baseline ? r.pAdv / r.baseline : 0, multi: myInPod > 1, ev: t.ev });
      });
    });
    return out;
  }, [res, entries]);

  const sortedRows = useMemo(() => {
    const val = (x) => ({ label: x.label + x.pod.podNo, pAdv: x.r.pAdv, edge: x.edge, win: x.r.pWin, mean: x.r.mean, size: x.pod.size, k: x.pod.k, ev: x.ev ?? -1 }[sort.key]);
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }, [rows, sort]);
  const th = (key, label, cls = 'num') => (
    <th className={'sortable ' + cls} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' ? 1 : -1) }))} aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );

  const contests = useMemo(() => {
    if (!pf || !port.labels) return [];
    return pf.groups.map((g) => {
      const pods = entries.filter((p) => p.contest === port.labels[g.group].key);
      const evSum = pods.reduce((s, p) => s + p.teams.filter((t) => t.mine).reduce((a, t) => a + (t.ev || 0), 0), 0);
      return { ...g, label: port.labels[g.group].label, pods: pods.length, size: [...new Set(pods.map((p) => p.size))].join('/'), k: [...new Set(pods.map((p) => p.k))].join('/'), p1: 1 - g.hist[0], ev: pods.some((p) => p.teams.some((t) => t.ev != null)) ? evSum : null, fee: pods[0] && pods[0].fee };
    }).sort((a, b) => (cSort.key === 'label' ? a.label.localeCompare(b.label) * cSort.dir : ((b[cSort.key] - a[cSort.key]) * -cSort.dir)));
  }, [pf, port, entries, cSort]);
  const cth = (key, label, cls = 'num') => (
    <th className={'sortable ' + cls} onClick={() => setCSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' ? 1 : -1) }))}>{label}{cSort.key === key ? (cSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );
  const udEv = rows.some((r) => r.ev != null) ? rows.reduce((s, r) => s + (r.ev || 0), 0) : null;

  return (
    <div className="grid">
      <UploadPanel store={store} onFiles={onFiles} removeFile={removeFile} setUsername={setUsername} busy={uploading} error={uploadError} note={uploadNote} />

      {formatsPresent.length > 0 && (
        <div className="controls" style={{ margin: 0 }}>
          <div className="seg" role="group" aria-label="Contest format">
            {formatsPresent.map((f) => <button key={f} aria-pressed={fmt === f} onClick={() => setFmt(f)}>{FORMATS[f].name}</button>)}
          </div>
          <span className="tiny">{FORMATS[fmt].scoring}</span>
          {status && status.running && <span className="tiny">Simulating all pods… {Math.round(status.progress * 100)}%</span>}
        </div>
      )}

      {formatsPresent.length > 0 && !pf && <div className="card">{status && status.running ? 'Simulating every pod together…' : 'Waiting for the simulation…'}</div>}

      {pf && (
        <>
          <div className="kpis">
            <div className="kpi"><div className="l">Your teams</div><div className="v">{pf.nTeams}</div><div className="d">in {entries.length} pods · {contests.length} contests</div></div>
            <div className="kpi"><div className="l">Expected to advance</div><div className="v">{num(pf.exp)}</div><div className="d">{pct(pf.exp / pf.nTeams, 1)} of your teams · from the simulation</div></div>
            <div className="kpi"><div className="l">Baseline to advance</div><div className="v">{num(pf.baseline)}</div><div className="d">{pct(pf.baseline / pf.nTeams, 1)} · if every team were equally strong</div></div>
            <div className="kpi"><div className="l">Edge vs. baseline</div><div className="v"><Delta v={pf.exp - pf.baseline} /></div><div className="d">{(pf.exp / pf.baseline).toFixed(2)}× the baseline</div></div>
            {udEv !== null && <div className="kpi"><div className="l">BBMDB's estimate</div><div className="v">{num(udEv)}</div><div className="d">sum of expected_advance_rate in the file</div></div>}
            <div className="kpi"><div className="l">At least one advances</div><div className="v">{dist.p0 < 0.0005 ? '>99.9%' : pct(1 - dist.p0, 1)}</div><div className="d">{dist.p0 < 0.0005 ? 'under 0.1%' : pct(dist.p0, 1)} chance of getting shut out</div></div>
          </div>

          <div className="card">
            <h2>How many of your teams advance?</h2>
            <div className="cap">
              Every pod is simulated together on the same simulated NFL week ({res.N.toLocaleString()} runs), so players you own in several pods rise and fall together.
              Bars = simulated distribution; orange line = what it would look like if each pod were independent; dashed grey = the equal-strength baseline.
              Spread (std. dev.): {dist.sd.toFixed(2)} simulated vs. {dist.sdInd.toFixed(2)} if independent{dist.sd > dist.sdInd + 0.02 ? ' - shared players make outcomes across your pods more all-or-nothing.' : ' - your pods share few players, so the two are nearly the same.'}
            </div>
            <div className="chips">
              <span className="chip">Most likely: <b>{dist.mode}</b> ({pct(pf.hist[dist.mode], 0)})</span>
              <span className="chip">Median: <b>{dist.med}</b></span>
              <span className="chip">80% range: <b>{dist.lo}–{dist.hi}</b></span>
              <span className="chip">At least {Math.round(pf.baseline)} (baseline): <b>{pct(dist.atLeastBase, 0)}</b></span>
            </div>
            <AdvHistChart sim={pf.hist} indep={pf.indep} base={pf.baseDist} />
            <div className="legend">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="sw" style={{ background: 'var(--series-1)' }} />Simulated · mean {num(pf.exp)}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="sw" style={{ background: 'var(--series-2)' }} />If pods were independent</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="sw" style={{ background: 'var(--text-secondary)' }} />Equal-strength baseline · mean {num(pf.baseline)}</span>
            </div>
          </div>

          <div className="card">
            <h2>By contest</h2>
            <div className="cap">Expected number of your teams to advance in each contest vs. the baseline (advance count ÷ pod size per team).</div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr>{cth('label', 'Contest', '')}<th className="num">Pods</th><th className="num">Pod size</th><th className="num">Advance</th>{cth('nTeams', 'Your teams')}{cth('exp', 'Expected')}{cth('baseline', 'Baseline')}<th className="num">Edge</th>{cth('p1', 'P(≥1 advances)')}{contests.some((c) => c.ev !== null) && <th className="num">Underdog est.</th>}</tr></thead>
                <tbody>
                  {contests.map((c) => (
                    <tr key={c.group}>
                      <td className="nm"><b>{c.label}</b>{c.fee ? <span className="tiny"> ${c.fee}</span> : null}</td>
                      <td className="num">{c.pods}</td><td className="num">{c.size}</td><td className="num">{c.k}</td><td className="num">{c.nTeams}</td>
                      <td className="num"><b>{num(c.exp, 2)}</b></td><td className="num">{num(c.baseline, 2)}</td><td className="num"><Delta v={c.exp - c.baseline} /></td>
                      <td className="num">{pct(c.p1, 0)}</td>
                      {contests.some((x) => x.ev !== null) && <td className="num">{c.ev !== null ? num(c.ev, 2) : '–'}</td>}
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 650 }}><td>Total</td><td className="num">{entries.length}</td><td /><td /><td className="num">{pf.nTeams}</td><td className="num">{num(pf.exp)}</td><td className="num">{num(pf.baseline)}</td><td className="num"><Delta v={pf.exp - pf.baseline} /></td><td />{contests.some((c) => c.ev !== null) && <td className="num">{num(udEv)}</td>}</tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2>Your teams, ranked</h2>
            <div className="cap">Click a column to sort. <b>Edge</b> = chance to advance ÷ baseline (advance count ÷ pod size). Click a team to open its pod.</div>
            <div className="tbl-wrap" style={{ maxHeight: 640, overflowY: 'auto' }}>
              <table className="tbl">
                <thead><tr><th className="num">#</th>{th('label', 'Contest · pod', '')}{th('size', 'Pod size')}{th('k', 'Advance')}{th('pAdv', 'P(advance)')}<th className="num">Baseline</th>{th('edge', 'Edge')}{th('win', 'P(win pod)')}{th('mean', 'Avg score')}{udEv !== null && th('ev', 'Underdog est.')}</tr></thead>
                <tbody>
                  {sortedRows.map((x, i) => (
                    <tr key={x.team.id} className="clickable" onClick={() => { selectTeam(x.pod.key, x.team.id); goTo('overview'); }}>
                      <td className="num">{i + 1}</td>
                      <td className="nm"><b>{x.label}</b> <span className="tiny">pod {x.pod.podNo}{x.multi ? ` · ${x.team.user}` : ''}{x.pod.lineup === 'sf' ? ' · superflex' : ''}</span></td>
                      <td className="num">{x.pod.size}</td><td className="num">{x.pod.k}</td>
                      <td className="num"><b>{pct(x.r.pAdv, 1)}</b></td><td className="num">{pct(x.r.baseline, 1)}</td>
                      <td className="num" style={{ color: x.edge >= 1 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{x.edge.toFixed(2)}×</td>
                      <td className="num">{pct(x.r.pWin, 1)}</td><td className="num">{num(x.r.mean)}</td>
                      {udEv !== null && <td className="num">{x.ev != null ? pct(x.ev, 1) : '–'}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
