import React, { useMemo, useRef, useState } from 'react';
import { FORMATS, U } from '../lab/labData.js';
import { BIG_FIELD, money, moneyD, num, pct } from '../util.js';
import { PayoutHist } from './PayoutCharts.jsx';
import PayoutEditor from './PayoutEditor.jsx';

const fmtDate = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function UploadPanel({ store, onFiles, removeFile, setUsername, busy, error, note }) {
  const inp = useRef(null);
  const [over, setOver] = useState(false);
  const empty = store.files.length === 0;
  const take = (list) => { if (list && list.length) onFiles(Array.from(list)); };
  return (
    <div className="card">
      <h2>{empty ? 'Upload your contests' : 'Uploaded files'}</h2>
      <div className="cap">
        Upload the CSV export for your DraftKings and/or Underdog best-ball finals. The format and which username is yours are detected automatically
        (yours is the one that appears in every contest). Field sizes and payouts come from the file. Uploads are remembered in this browser; uploading the same contest again replaces it,
        and uploading a new week's file replaces last week's files.
      </div>
      <label className={'drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
        <input ref={inp} type="file" accept=".csv,text/csv" multiple style={{ display: 'none' }} onChange={(e) => { take(e.target.files); e.target.value = ''; }} />
        <b>{busy ? 'Reading file…' : 'Choose CSV file(s)'}</b> <span className="muted">or drop them here</span>
        <div className="tiny" style={{ marginTop: 4 }}>DraftKings: Contest ID, Entry Key, Username, Player, … + pod_size and payouts · Underdog: pod_id, team_id, username, player_name, … + payouts if it has them</div>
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
                  {f.podCount} contests · {f.teamCount} teams · {f.rowCount.toLocaleString()} rows · you are{' '}
                  {f.candidates.length > 1
                    ? <select value={f.username} onChange={(e) => setUsername(f.id, e.target.value)}>{f.candidates.map((u) => <option key={u}>{u}</option>)}</select>
                    : <b>{f.username}</b>} ({f.mineCount} of your teams{f.inAll ? ', present in every contest' : ''})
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
              <button className="btn" onClick={() => { if (window.confirm(`Remove ${f.name} and its ${f.podCount} contests?`)) removeFile(f.id); }}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const signCol = (v) => ({ color: v >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' });

export default function Portfolio({ store, onFiles, removeFile, setUsername, uploading, uploadError, uploadNote, fmt, setFmt, formatsPresent, port, both, status, entries, setPayouts, selectTeam, goTo }) {
  const res = port && port.result;
  const pf = res && res.portfolio && res.portfolio.pay ? res.portfolio : null;
  const [sort, setSort] = useState({ key: 'ev', dir: -1 });
  const [cSort, setCSort] = useState({ key: 'ev', dir: -1 });
  const [scope, setScope] = useState('all');   // which contest the payout distribution shows

  const rows = useMemo(() => {
    if (!pf) return [];
    const out = [];
    let i = 0;
    entries.forEach((pod) => {
      const myInPod = pod.teams.filter((t) => t.mine).length;
      let nth = 0;
      pod.teams.forEach((t) => {
        const r = res.teams[i++];
        if (!t.mine || !r) return;
        nth++;
        out.push({ pod, team: t, r, label: pod.contestShort, nth: myInPod > 1 ? nth : 0, edge: r.evBase ? r.ev / r.evBase : 0 });
      });
    });
    return out;
  }, [pf, res, entries]);

  const sortedRows = useMemo(() => {
    const val = (x) => ({ label: x.label + x.pod.podNo, ev: x.r.ev, med: x.r.medPay, hi: x.r.hiPay, base: x.r.evBase, edge: x.edge, win: x.r.pWin, beat: x.r.pBeat, fin: -x.r.expRank, mean: x.r.mean, size: x.pod.size }[sort.key]);
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || b.r.ev - a.r.ev; });
  }, [rows, sort]);
  const th = (key, label, cls = 'num', title) => (
    <th className={'sortable ' + cls} title={title} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' ? 1 : -1) }))} aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );

  const contests = useMemo(() => {
    if (!pf || !port.labels) return [];
    return pf.groups.filter((g) => port.labels[g.group]).map((g) => {
      const pods = entries.filter((p) => p.contest === port.labels[g.group].key);
      return { ...g, label: port.labels[g.group].label, pods: pods.length, size: [...new Set(pods.map((p) => p.size))].join('/'), top: pods[0] && pods[0].payouts.length ? pods[0].payouts[0] : null, med: g.pay.med, edge: g.ev - g.evBase };
    }).sort((a, b) => (cSort.key === 'label' ? a.label.localeCompare(b.label) : (a[cSort.key] || 0) - (b[cSort.key] || 0)) * cSort.dir);
  }, [pf, port, entries, cSort]);
  const cth = (key, label, cls = 'num', title) => (
    <th className={'sortable ' + cls} title={title} onClick={() => setCSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' ? 1 : -1) }))}>{label}{cSort.key === key ? (cSort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );
  const shownGroup = contests.find((c) => String(c.group) === scope);
  const stats = pf && (shownGroup ? shownGroup.pay : pf.pay);

  return (
    <div className="grid">
      <UploadPanel store={store} onFiles={onFiles} removeFile={removeFile} setUsername={setUsername} busy={uploading} error={uploadError} note={uploadNote} />

      {both && (
        <div className="card">
          <h2>Both sites together</h2>
          <div className="cap">Your {both.nTeams} DraftKings and Underdog teams on the same {both.N.toLocaleString()} simulated weeks: a player who booms on one site booms on the other.</div>
          <div className="kpis">
            <div className="kpi"><div className="l">Expected payout (EV)</div><div className="v">{money(both.ev)}</div><div className="d">{money(both.evBase)} at an equal share (<span style={signCol(both.ev - both.evBase)}>{moneyD(both.ev - both.evBase)}</span>)</div></div>
            <div className="kpi"><div className="l">Median payout</div><div className="v">{money(both.pay.med)}</div><div className="d">half of weeks pay more, half less</div></div>
            <div className="kpi"><div className="l">8 weeks in 10</div><div className="v" style={{ fontSize: 20 }}>{money(both.pay.q10)} – {money(both.pay.q90)}</div><div className="d">1 in 10 pays less, 1 in 10 pays more</div></div>
            <div className="kpi"><div className="l">Win at least one contest</div><div className="v">{pct(both.pWinAny, 1)}</div><div className="d">on either site</div></div>
          </div>
          <PayoutHist stats={both.pay} />
        </div>
      )}

      {formatsPresent.length > 0 && (
        <div className="controls" style={{ margin: 0 }}>
          <div className="seg" role="group" aria-label="Contest format">
            {formatsPresent.map((f) => <button key={f} aria-pressed={fmt === f} onClick={() => setFmt(f)}>{FORMATS[f].name}</button>)}
          </div>
          <span className="tiny">{FORMATS[fmt].scoring}</span>
          {status && status.running && <span className="tiny">Simulating all contests… {Math.round(status.progress * 100)}%</span>}
        </div>
      )}

      {formatsPresent.length > 0 && !pf && <div className="card">{status && status.running ? 'Simulating every contest together…' : 'Waiting for the simulation…'}</div>}

      {pf && (
        <>
          <div className="kpis">
            <div className="kpi"><div className="l">Your teams</div><div className="v">{pf.nTeams}</div><div className="d">in {plural(contests.length, 'contest')}</div></div>
            <div className="kpi"><div className="l">Expected payout (EV)</div><div className="v">{money(pf.ev)}</div><div className="d">average over {res.N.toLocaleString()} simulated weeks</div></div>
            <div className="kpi"><div className="l">Median payout</div><div className="v">{money(pf.pay.med)}</div><div className="d">half of weeks pay more, half less</div></div>
            <div className="kpi"><div className="l">Equal share</div><div className="v">{money(pf.evBase)}</div><div className="d">if every team were equally strong · you're <span style={signCol(pf.ev - pf.evBase)}>{moneyD(pf.ev - pf.evBase)}</span></div></div>
            <div className="kpi"><div className="l">8 weeks in 10</div><div className="v" style={{ fontSize: 20 }}>{money(pf.pay.q10)} – {money(pf.pay.q90)}</div><div className="d">1 in 10 pays less, 1 in 10 pays more</div></div>
            <div className="kpi"><div className="l">Win at least one contest</div><div className="v">{pct(pf.pWinAny, 1)}</div><div className="d">any of your teams finishes 1st</div></div>
          </div>

          <div className="card">
            <h2>What your teams could win</h2>
            <div className="cap">
              Total payout {shownGroup ? <>in <b>{shownGroup.label}</b></> : 'across all your teams'}, with every contest played on the same simulated NFL week, so teams that share players rise and fall together.
              {stats.ev > stats.med * 1.15 ? ' The EV sits above the median because a few big finishes pull the average up: a typical week pays closer to the median.' : ''}
            </div>
            {contests.length > 1 && <div className="controls"><label>Show <select value={shownGroup ? scope : 'all'} onChange={(e) => setScope(e.target.value)}><option value="all">All contests</option>{[...contests].sort((a, b) => a.label.localeCompare(b.label)).map((c) => <option key={c.group} value={String(c.group)}>{c.label}</option>)}</select></label></div>}
            <div className="chips">
              <span className="chip">EV: <b>{money(stats.ev)}</b></span>
              <span className="chip">Median: <b>{money(stats.med)}</b></span>
              <span className="chip">Middle half: <b>{money(stats.q25)} – {money(stats.q75)}</b></span>
              <span className="chip">Best 1 in 100: <b>{money(stats.q99)}+</b></span>
              <span className="chip">Beat the EV: <b>{pct(stats.pAboveEv, 0)}</b> of weeks</span>
              {stats.pZero > 0 && <span className="chip">Win nothing: <b>{pct(stats.pZero, 0)}</b></span>}
            </div>
            <PayoutHist stats={stats} />
          </div>

          <div className="card">
            <h2>By contest</h2>
            <div className="cap">EV and median are for all of your teams in the contest together. <b>Equal share</b> = prize pool ÷ field size, for each of your teams.</div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr>{cth('label', 'Contest', '')}<th className="num">Field</th>{cth('nTeams', 'Your teams')}{cth('top', '1st pays')}{cth('ev', 'EV')}{cth('med', 'Median')}{cth('evBase', 'Equal share')}{cth('edge', 'EV vs. share')}{cth('pWinAny', 'P(win)')}</tr></thead>
                <tbody>
                  {contests.map((c) => (
                    <tr key={c.group}>
                      <td className="nm"><b>{c.label}</b>{c.top === null ? <> <span className="pill flag">no payouts</span></> : null}</td>
                      <td className="num">{c.size}{c.pods > 1 ? <span className="tiny"> × {c.pods}</span> : null}</td><td className="num">{c.nTeams}</td><td className="num">{money(c.top)}</td>
                      <td className="num"><b>{money(c.ev)}</b></td><td className="num">{money(c.med)}</td><td className="num">{money(c.evBase)}</td><td className="num" style={signCol(c.edge)}>{moneyD(c.edge)}</td>
                      <td className="num">{pct(c.pWinAny, 1)}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 650 }}><td title="Medians don't add up across contests, so this one comes from the combined simulation">Total</td><td /><td className="num">{pf.nTeams}</td><td /><td className="num">{money(pf.ev)}</td><td className="num">{money(pf.pay.med)}</td><td className="num">{money(pf.evBase)}</td><td className="num" style={signCol(pf.ev - pf.evBase)}>{moneyD(pf.ev - pf.evBase)}</td><td className="num">{pct(pf.pWinAny, 1)}</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h2>Your teams, ranked</h2>
            <div className="cap">Click a column to sort. <b>Edge</b> = EV ÷ an equal share of the prizes. <b>1 in 10</b> = the payout the team reaches or beats in its best 10% of weeks. Click a team to open it.</div>
            <div className="tbl-wrap" style={{ maxHeight: 640, overflowY: 'auto' }}>
              <table className="tbl">
                <thead><tr><th className="num">#</th>{th('label', 'Contest', '')}{th('size', 'Field')}{th('ev', 'EV')}{th('med', 'Median')}{th('hi', '1 in 10')}{th('edge', 'Edge')}{th('win', 'P(win)')}{th('beat', 'Beats share', 'num', 'Chance of a payout above an equal share of the prizes')}{th('fin', 'Avg finish')}{th('mean', 'Avg score')}</tr></thead>
                <tbody>
                  {sortedRows.map((x, i) => (
                    <tr key={x.pod.key + x.team.id} className="clickable" onClick={() => { selectTeam(x.pod.key, x.team.id); goTo('overview'); }}>
                      <td className="num">{i + 1}</td>
                      <td className="nm"><b>{x.label}</b> <span className="tiny">{x.nth ? `team ${x.nth}` : ''}{x.pod.lineup === 'sf' ? ' · superflex' : ''}</span></td>
                      <td className="num">{x.pod.size}</td>
                      <td className="num"><b>{money(x.r.ev)}</b></td><td className="num">{money(x.r.medPay)}</td><td className="num">{money(x.r.hiPay)}</td>
                      <td className="num" style={signCol(x.edge - 1)}>{x.r.evBase ? `${x.edge.toFixed(2)}×` : '–'}</td>
                      <td className="num">{pct(x.r.pWin, x.pod.size > BIG_FIELD ? 2 : 1)}</td><td className="num">{pct(x.r.pBeat, 0)}</td>
                      <td className="num">{num(x.r.expRank, x.pod.size > BIG_FIELD ? 0 : 1)}<span className="tiny"> of {x.pod.size}</span></td><td className="num">{num(x.r.mean)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      <PayoutEditor pods={entries} setPayouts={setPayouts} />
    </div>
  );
}
