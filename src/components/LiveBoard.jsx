import React, { useMemo, useState } from 'react';
import OddsChart, { Spark } from './OddsChart.jsx';
import { FORMATS, getPlayer, playChance } from '../lab/labData.js';
import { bestBallPoints, rankPod } from '../lab/standings.js';
import { seriesFor, sumSeries, snapshotCount } from '../lab/history.js';
import { etLabel } from '../lab/timeAxis.js';
import { liveSummary } from '../data/live.js';
import { num, pct } from '../util.js';

const POS = new Set(['QB', 'RB', 'WR', 'TE']);
const tier = (p) => (p >= 0.75 ? 'strong' : p >= 0.25 ? 'bubble' : 'long');
const TIER_LABEL = { strong: 'Likely (75%+)', bubble: 'Bubble (25–75%)', long: 'Long shot (<25%)' };
const signed = (x, d = 1) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);

// Every one of your teams on one page: where it stands right now (points banked, rank in its pod, margin to the cut),
// what is still to come, and how its chance to advance has moved since the first reading.
export default function LiveBoard({ podsByFmt, port, status, simSettings, live, liveGame, hist, axis, selectTeam, goTo, clearHistory }) {
  const [fmtF, setFmtF] = useState('all');
  const [tierF, setTierF] = useState('all');
  const [sort, setSort] = useState({ key: 'adv', dir: -1 });

  const { rows, started } = useMemo(() => {
    const out = [];
    let any = false;
    for (const fmt of ['dk', 'ud']) {
      const r = port[fmt] && port[fmt].result;
      const pods = podsByFmt[fmt];
      if (!r || !pods.length || r.teams.length !== pods.reduce((s, p) => s + p.teams.length, 0)) continue;   // still simulating, or stale
      const pins = (fmt === 'dk' ? simSettings.actual : simSettings.actualUD) || {};
      const lm = (simSettings.liveEntries && simSettings.liveEntries[fmt]) || {};
      const isPinned = (id) => { const a = pins[id]; return a !== undefined && a !== null && a !== '' && !Number.isNaN(Number(a)); };
      const ptsOf = (id) => (isPinned(id) ? Number(pins[id]) : (lm[id] ? lm[id].off : 0));
      const posOf = (id) => { const p = getPlayer(id); return p ? p.pos : ''; };
      let i = 0;
      pods.forEach((pod) => {
        const sf = pod.lineup === 'sf';
        const trs = pod.teams.map((t) => ({ t, tr: r.teams[i++] }));
        const base = trs.map(({ t, tr }) => ({ cur: bestBallPoints(t.players.map((id) => ({ pos: posOf(id), pts: ptsOf(id) })), sf), proj: tr.mean }));
        if (base.some((b) => b.cur > 0)) any = true;
        const rk = rankPod(base, pod.k);
        const mineN = pod.teams.filter((t) => t.mine).length;
        let nth = 0;
        trs.forEach(({ t, tr }, j) => {
          if (!t.mine) return;
          nth++;
          const key = pod.key + '|' + t.id;
          const pts = seriesFor(hist, fmt, key);
          const left = t.players.filter((id) => POS.has(posOf(id)) && !isPinned(id) && playChance(id, fmt, simSettings) > 0.02).length;
          out.push({
            key, fmt, pod, team: t, label: `${pod.contestShort} · pod ${pod.podNo}${mineN > 1 ? ` · team ${nth}` : ''}`,
            adv: tr.pAdv, base: tr.baseline, k: pod.k, size: pod.size, cur: base[j].cur, proj: tr.mean, toCome: Math.max(0, tr.mean - base[j].cur), left,
            ...rk[j], points: pts, first: pts.length ? pts[0] : null, delta: pts.length > 1 ? tr.pAdv - pts[0].p : null,
          });
        });
      });
    }
    return { rows: out, started: any };
  }, [podsByFmt, port, simSettings, hist]);

  const fmts = ['dk', 'ud'].filter((f) => podsByFmt[f].length);
  const running = Object.values(status || {}).some((s) => s && s.running);
  const shown = useMemo(() => {
    const f = rows.filter((r) => (fmtF === 'all' || r.fmt === fmtF) && (tierF === 'all' || (tierF === 'in' ? r.inSpot : tierF === 'out' ? !r.inSpot : tier(r.adv) === tierF)));
    const val = (r) => (sort.key === 'label' ? r.label : sort.key === 'delta' ? (r.delta === null ? -9 : r.delta) : sort.key === 'rank' ? r.rLive : r[sort.key] === null ? -999 : r[sort.key]);
    return f.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir || b.adv - a.adv; });
  }, [rows, fmtF, tierF, sort]);

  if (!rows.length) return <div className="card">{running || fmts.length ? 'Simulating your teams…' : 'Upload a DraftKings or Underdog pods CSV on the Portfolio tab first.'}</div>;

  const inView = rows.filter((r) => fmtF === 'all' || r.fmt === fmtF);
  const exp = inView.reduce((s, r) => s + r.adv, 0), baseExp = inView.reduce((s, r) => s + r.base, 0);
  const inSpot = inView.filter((r) => r.inSpot).length;
  const counts = { strong: 0, bubble: 0, long: 0 }; inView.forEach((r) => { counts[tier(r.adv)]++; });
  const gs = liveSummary(live);
  const inPlay = liveGame && liveGame.inPlay > 0 ? liveGame.inPlay : gs.inPlay;
  const movers = inView.filter((r) => r.delta !== null);
  const rising = [...movers].sort((a, b) => b.delta - a.delta).slice(0, 4).filter((r) => r.delta > 0.005);
  const falling = [...movers].sort((a, b) => a.delta - b.delta).slice(0, 4).filter((r) => r.delta < -0.005);
  const preGame = hist && ['dk', 'ud'].some((f) => hist[f].snaps[0] && hist[f].snaps[0].rec === 'baseline');
  const firstT = hist ? Math.min(...['dk', 'ud'].map((f) => (hist[f].snaps[0] ? hist[f].snaps[0].t : Infinity))) : Infinity;
  const total = sumSeries(hist, fmts.filter((f) => fmtF === 'all' || f === fmtF).map((f) => ({ fmt: f, keys: rows.filter((r) => r.fmt === f).map((r) => r.key) })));

  const th = (key, label, cls = '', title) => (
    <th className={'sortable ' + cls} title={title} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' || key === 'rank' ? 1 : -1) }))}
      aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );
  const open = (r) => { selectTeam(r.pod.key, r.team.id); goTo('overview'); };
  const mover = (r) => (
    <li key={r.key}><a href="#" onClick={(e) => { e.preventDefault(); open(r); }}>{r.label}</a> <span className="tiny">{FORMATS[r.fmt].short || r.fmt.toUpperCase()}</span>: {pct(r.first.p, 0)} → <b>{pct(r.adv, 0)}</b> <span style={{ color: r.delta >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>({signed(r.delta * 100)} pp)</span></li>
  );

  return (
    <div>
      <div className="controls" style={{ marginTop: 0 }}>
        <h2 style={{ margin: 0 }}>Live board</h2>
        {inPlay > 0 ? <span className="pill flag">LIVE</span> : null}
        {fmts.length > 1 && <div className="seg" role="group" aria-label="Site">
          <button aria-pressed={fmtF === 'all'} onClick={() => setFmtF('all')}>Both sites</button>
          {fmts.map((f) => <button key={f} aria-pressed={fmtF === f} onClick={() => setFmtF(f)}>{FORMATS[f].name}</button>)}
        </div>}
        <div className="seg" role="group" aria-label="Show">
          {[['all', 'All'], ['strong', 'Likely'], ['bubble', 'Bubble'], ['long', 'Long shot'], ['in', 'In a spot now'], ['out', 'Out of a spot']].map(([k, l]) => <button key={k} aria-pressed={tierF === k} onClick={() => setTierF(k)}>{l}</button>)}
        </div>
      </div>

      <div className="kpis" style={{ marginTop: 12 }}>
        <div className="kpi"><div className="l">Your teams</div><div className="v">{inView.length}</div><div className="d">{fmts.filter((f) => fmtF === 'all' || f === fmtF).map((f) => `${inView.filter((r) => r.fmt === f).length} ${FORMATS[f].name}`).join(' · ')}</div></div>
        <div className="kpi"><div className="l">Expected to advance</div><div className="v">{num(exp, 2)}</div><div className="d">{num(baseExp, 2)} at even odds ({exp - baseExp >= 0 ? '+' : '−'}{Math.abs(exp - baseExp).toFixed(2)})</div></div>
        <div className="kpi"><div className="l">In a spot right now</div><div className="v">{started ? inSpot : '–'}</div><div className="d">{started ? `of ${inView.length} by live points` : 'nothing played yet'}</div></div>
        <div className="kpi"><div className="l">Games</div><div className="v">{gs.total ? `${gs.final}/${gs.total}` : '–'}</div><div className="d">{gs.total ? `final${inPlay ? `, ${inPlay} in progress` : ''}` : 'schedule not loaded'}</div></div>
        <div className="kpi"><div className="l">Where your teams stand</div><div className="d" style={{ marginTop: 6, lineHeight: 1.7 }}>{Object.keys(TIER_LABEL).map((k) => <div key={k}><b>{counts[k]}</b> {TIER_LABEL[k]}</div>)}</div></div>
      </div>

      <div className="card">
        <h2>Expected advancers over the week</h2>
        {!axis ? <div className="muted">The game schedule hasn't loaded yet, so the time axis can't be drawn.</div>
          : total.length < 2 ? <div className="muted">{snapshotCount(hist) ? `One reading so far (${etLabel(firstT)}).` : 'No readings yet.'} A reading is saved each time the simulations update while games are on. Sets of games that finished while this page was closed are re-simulated automatically, so this fills in on its own.</div>
            : <>
              <div className="cap">How many of your {inView.length} teams the model expects to advance, at each update. Time is squeezed so only game windows take room: a solid tick starts a window, a dashed tick ends it, grey bands are idle stretches. Dashed stretches have no readings in between: odds were re-simulated at the end of each set of games that finished while the page was closed (pre-game odds with nothing locked, then with each set's final scores locked), so only the endpoints are known.</div>
              <OddsChart axis={axis} series={[{ id: 'exp', name: 'Expected advancers', color: 'var(--series-1)', width: 2.5, points: total }]} yMax={Math.max(baseExp, ...total.map((p) => p.p)) * 1.15} yTicks={niceTicks(Math.max(baseExp, ...total.map((p) => p.p)) * 1.15)} fmtTick={(v) => String(Math.round(v * 10) / 10)} fmtTip={(v) => v.toFixed(2)} baseline={{ v: baseExp, label: 'even odds' }} label="Expected number of your teams that advance, over the week" height={230} />
            </>}
        {(rising.length > 0 || falling.length > 0) && (
          <div className="grid g2" style={{ marginTop: 10 }}>
            <div><div className="tiny"><b>Biggest risers</b> since {etLabel(firstT)}</div><ul style={{ margin: '4px 0', paddingLeft: 18 }}>{rising.map(mover)}</ul></div>
            <div><div className="tiny"><b>Biggest fallers</b></div><ul style={{ margin: '4px 0', paddingLeft: 18 }}>{falling.map(mover)}</ul></div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="cap" style={{ marginTop: 0 }}>
          <b>Live pts</b> = best-ball points already banked (final games plus games in progress). <b>Margin</b> = live points ahead of the first team out of an advancing spot (+) or behind the last team in (−). <b>To come</b> = the simulation's expected final score minus live points. <b>Left</b> = players still to play (active and not final).
          <b> Change</b> = chance to advance now minus the first reading{Number.isFinite(firstT) ? ` (${preGame ? 'pre-game odds' : etLabel(firstT)})` : ''}. Click a row to open its pod.
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr>
              {th('label', 'Team')}
              {th('adv', 'Advance', 'num', 'Chance to advance (top k, or the pod winner)')}
              {th('delta', 'Change', 'num', 'Percentage points since the first recorded reading')}
              <th>Trend</th>
              {th('cur', 'Live pts', 'num')}
              {th('rank', 'Live rank', 'num')}
              {th('margin', 'Margin', 'num')}
              {th('toCome', 'To come', 'num')}
              {th('left', 'Left', 'num')}
            </tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.key} className="clickable" onClick={() => open(r)}>
                <td><b>{r.label}</b> <span className="pill">{r.fmt === 'dk' ? 'DK' : 'UD'}</span> <span className="tiny">{r.size} teams, {r.k === 1 ? 'winner' : `top ${r.k}`}</span></td>
                <td className="num"><b style={{ color: tier(r.adv) === 'strong' ? 'var(--pos-ink)' : tier(r.adv) === 'long' ? 'var(--text-secondary)' : 'inherit' }}>{pct(r.adv, 1)}</b></td>
                <td className="num" style={r.delta === null ? null : { color: r.delta >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{r.delta === null ? '–' : signed(r.delta * 100)}</td>
                <td><Spark axis={axis || { total: 1, xOf: () => 0 }} points={axis ? r.points : []} color={r.delta !== null && r.delta < 0 ? 'var(--neg-ink)' : 'var(--accent)'} /></td>
                <td className="num"><b>{num(r.cur)}</b></td>
                <td className="num">{started ? <>{r.tieLive ? 'T' : ''}{r.rLive}<span className="tiny"> of {r.size}</span>{r.inSpot ? <span className="pill" style={{ marginLeft: 4 }}>in</span> : null}</> : '–'}</td>
                <td className="num" style={!started || r.margin === null ? null : { color: r.margin >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{!started || r.margin === null ? '–' : signed(r.margin)}</td>
                <td className="num">{num(r.toCome)}</td>
                <td className="num">{r.left}</td>
              </tr>))}</tbody>
          </table>
          {!shown.length && <div className="muted" style={{ padding: 12 }}>No teams match this filter.</div>}
        </div>
        <div className="tiny" style={{ marginTop: 8 }}>
          {snapshotCount(hist)} odds readings saved in this browser{Number.isFinite(firstT) ? `, from ${etLabel(firstT)}` : ''}. Live readings are only added when the live state changes; missing ones for finished sets of games are re-simulated using today's projections and injury inputs. Edits you make on the Inputs tab are included in later readings.{' '}
          <button type="button" className="linkbtn" onClick={() => { if (window.confirm('Delete all saved odds readings for this week?')) clearHistory(); }}>clear history</button>
        </div>
      </div>
    </div>
  );
}

function niceTicks(max) {
  const step = max <= 3 ? 0.5 : max <= 6 ? 1 : max <= 14 ? 2 : max <= 30 ? 5 : 10;
  const out = []; for (let v = 0; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
