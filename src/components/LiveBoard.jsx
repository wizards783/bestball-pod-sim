import React, { useMemo, useState } from 'react';
import OddsChart, { Spark } from './OddsChart.jsx';
import { FORMATS, getPlayer, playChance } from '../lab/labData.js';
import { bestBallPoints, rankPod } from '../lab/standings.js';
import { seriesFor, sumSeries, snapshotCount } from '../lab/history.js';
import { etLabel } from '../lab/timeAxis.js';
import { liveSummary } from '../data/live.js';
import { money, moneyD, num, pct } from '../util.js';
import { payAt } from '../lab/payouts.js';

const POS = new Set(['QB', 'RB', 'WR', 'TE']);
// EV against an equal share of the prizes
const tier = (r) => (!(r.base > 0) ? 'even' : r.ev >= r.base * 1.5 ? 'strong' : r.ev >= r.base * 0.75 ? 'even' : 'long');
const TIER_LABEL = { strong: 'Strong (EV 1.5× share or more)', even: 'Around an equal share', long: 'Behind (under 0.75×)' };

// Every one of your teams on one page: where it stands right now (points banked, place, what that place pays),
// what is still to come, and how its expected payout has moved since the first reading.
export default function LiveBoard({ podsByFmt, port, status, simSettings, live, liveGame, hist, axis, selectTeam, goTo, clearHistory }) {
  const [fmtF, setFmtF] = useState('all');
  const [tierF, setTierF] = useState('all');
  const [sort, setSort] = useState({ key: 'ev', dir: -1 });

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
            key, fmt, pod, team: t, label: `${pod.contestShort}${mineN > 1 ? ` · team ${nth}` : ''}`,
            ev: tr.ev, med: tr.medPay, base: tr.evBase, win: tr.pWin, now: payAt(pod.payouts, rk[j].rLive, base.filter((b) => Math.round(b.cur * 100) === Math.round(base[j].cur * 100)).length), size: pod.size, cur: base[j].cur, proj: tr.mean, toCome: Math.max(0, tr.mean - base[j].cur), left,
            ...rk[j], points: pts, first: pts.length ? pts[0] : null, delta: pts.length > 1 ? tr.ev - pts[0].p : null,
          });
        });
      });
    }
    return { rows: out, started: any };
  }, [podsByFmt, port, simSettings, hist]);

  const fmts = ['dk', 'ud'].filter((f) => podsByFmt[f].length);
  const running = Object.values(status || {}).some((s) => s && s.running);
  const shown = useMemo(() => {
    const f = rows.filter((r) => (fmtF === 'all' || r.fmt === fmtF) && (tierF === 'all' || tier(r) === tierF));
    const val = (r) => (sort.key === 'label' ? r.label : sort.key === 'delta' ? (r.delta === null ? -1e12 : r.delta) : sort.key === 'rank' ? r.rLive : r[sort.key] === null ? -999 : r[sort.key]);
    return f.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir || b.ev - a.ev; });
  }, [rows, fmtF, tierF, sort]);

  if (!rows.length) return <div className="card">{running || fmts.length ? 'Simulating your teams…' : 'Upload a DraftKings or Underdog contest CSV on the Portfolio tab first.'}</div>;

  const inView = rows.filter((r) => fmtF === 'all' || r.fmt === fmtF);
  const exp = inView.reduce((s, r) => s + r.ev, 0), baseExp = inView.reduce((s, r) => s + r.base, 0);
  const nowTotal = inView.reduce((s, r) => s + r.now, 0);
  const counts = { strong: 0, even: 0, long: 0 }; inView.forEach((r) => { counts[tier(r)]++; });
  const medians = fmts.filter((f) => (fmtF === 'all' || f === fmtF) && port[f] && port[f].result && port[f].result.portfolio.pay).map((f) => ({ f, med: port[f].result.portfolio.pay.med }));
  const both = fmtF === 'all' && fmts.length > 1 && port.both ? port.both.res : null;   // both sites on the same simulated weeks
  const gs = liveSummary(live);
  const inPlay = liveGame && liveGame.inPlay > 0 ? liveGame.inPlay : gs.inPlay;
  const movers = inView.filter((r) => r.delta !== null);
  const rising = [...movers].sort((a, b) => b.delta - a.delta).slice(0, 4).filter((r) => r.delta > r.first.p * 0.02 + 0.01);
  const falling = [...movers].sort((a, b) => a.delta - b.delta).slice(0, 4).filter((r) => r.delta < -(r.first.p * 0.02 + 0.01));
  const preGame = hist && ['dk', 'ud'].some((f) => hist[f].snaps[0] && hist[f].snaps[0].rec === 'baseline');
  const firstT = hist ? Math.min(...['dk', 'ud'].map((f) => (hist[f].snaps[0] ? hist[f].snaps[0].t : Infinity))) : Infinity;
  const total = sumSeries(hist, fmts.filter((f) => fmtF === 'all' || f === fmtF).map((f) => ({ fmt: f, keys: rows.filter((r) => r.fmt === f).map((r) => r.key) })));

  const th = (key, label, cls = '', title) => (
    <th className={'sortable ' + cls} title={title} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'label' || key === 'rank' ? 1 : -1) }))}
      aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );
  const open = (r) => { selectTeam(r.pod.key, r.team.id); goTo('overview'); };
  const mover = (r) => (
    <li key={r.key}><a href="#" onClick={(e) => { e.preventDefault(); open(r); }}>{r.label}</a> <span className="tiny">{FORMATS[r.fmt].short || r.fmt.toUpperCase()}</span>: {money(r.first.p)} → <b>{money(r.ev)}</b> <span style={{ color: r.delta >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>({moneyD(r.delta)})</span></li>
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
          {[['all', 'All'], ['strong', 'Strong'], ['even', 'Around share'], ['long', 'Behind']].map(([k, l]) => <button key={k} aria-pressed={tierF === k} onClick={() => setTierF(k)}>{l}</button>)}
        </div>
      </div>

      <div className="kpis" style={{ marginTop: 12 }}>
        <div className="kpi"><div className="l">Your teams</div><div className="v">{inView.length}</div><div className="d">{fmts.filter((f) => fmtF === 'all' || f === fmtF).map((f) => `${inView.filter((r) => r.fmt === f).length} ${FORMATS[f].name}`).join(' · ')}</div></div>
        <div className="kpi"><div className="l">Expected payout (EV)</div><div className="v">{money(exp)}</div><div className="d">{money(baseExp)} at an equal share ({moneyD(exp - baseExp)})</div></div>
        <div className="kpi"><div className="l">Median payout</div><div className="v">{both ? money(both.pay.med) : medians.length ? medians.map((x) => money(x.med)).join(' + ') : '–'}</div><div className="d">{both ? 'both sites together; half of weeks pay more' : medians.length > 1 ? `${medians.map((x) => FORMATS[x.f].name).join(' + ')}, one median each` : 'half of weeks pay more'}</div></div>
        <div className="kpi"><div className="l">If it ended now</div><div className="v">{started ? money(nowTotal) : '–'}</div><div className="d">{started ? 'payout at your live places' : 'nothing played yet'}</div></div>
        <div className="kpi"><div className="l">Games</div><div className="v">{gs.total ? `${gs.final}/${gs.total}` : '–'}</div><div className="d">{gs.total ? `final${inPlay ? `, ${inPlay} in progress` : ''}` : 'schedule not loaded'}</div></div>
        <div className="kpi"><div className="l">Where your teams stand</div><div className="d" style={{ marginTop: 6, lineHeight: 1.7 }}>{Object.keys(TIER_LABEL).map((k) => <div key={k}><b>{counts[k]}</b> {TIER_LABEL[k]}</div>)}</div></div>
      </div>

      <div className="card">
        <h2>Expected payout over the week</h2>
        {!axis ? <div className="muted">The game schedule hasn't loaded yet, so the time axis can't be drawn.</div>
          : total.length < 2 ? <div className="muted">{snapshotCount(hist) ? `One reading so far (${etLabel(firstT)}).` : 'No readings yet.'} A reading is saved each time the simulations update while games are on. Sets of games that finished while this page was closed are re-simulated automatically, so this fills in on its own.</div>
            : <>
              <div className="cap">The combined EV of your {inView.length} teams at each update. Time is squeezed so only game windows take room: a solid tick starts a window, a dashed tick ends it, grey bands are idle stretches. Dashed stretches have no readings in between: EV was re-simulated at the end of each set of games that finished while the page was closed (pre-game with nothing locked, then with each set's final scores locked), so only the endpoints are known.</div>
              <OddsChart axis={axis} series={[{ id: 'exp', name: 'EV', color: 'var(--series-1)', width: 2.5, points: total }]} yMax={Math.max(baseExp, ...total.map((p) => p.p)) * 1.15} baseline={{ v: baseExp, label: 'equal share' }} label="Combined expected payout of your teams over the week" height={230} />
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
          <b>Live pts</b> = best-ball points already banked (final games plus games in progress). <b>Pays now</b> = the payout if the contest ended at the live places. <b>To come</b> = the simulation's expected final score minus live points. <b>Left</b> = players still to play (active and not final).
          <b> Change</b> = EV now minus the first reading{Number.isFinite(firstT) ? ` (${preGame ? 'pre-game' : etLabel(firstT)})` : ''}. Click a row to open its contest.
        </div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr>
              {th('label', 'Team')}
              {th('ev', 'EV', 'num', 'Average payout across the simulated weeks')}
              {th('delta', 'Change', 'num', 'Dollars of EV since the first recorded reading')}
              {th('med', 'Median', 'num', 'Half of simulated weeks pay more, half less')}
              {th('win', 'P(win)', 'num', 'Chance to finish 1st')}
              <th>Trend</th>
              {th('cur', 'Live pts', 'num')}
              {th('rank', 'Live rank', 'num')}
              {th('now', 'Pays now', 'num', 'Payout if the contest ended at the live places')}
              {th('toCome', 'To come', 'num')}
              {th('left', 'Left', 'num')}
            </tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.key} className="clickable" onClick={() => open(r)}>
                <td><b>{r.label}</b> <span className="pill">{r.fmt === 'dk' ? 'DK' : 'UD'}</span> <span className="tiny">field of {r.size}</span></td>
                <td className="num"><b style={{ color: tier(r) === 'strong' ? 'var(--pos-ink)' : tier(r) === 'long' ? 'var(--text-secondary)' : 'inherit' }}>{money(r.ev)}</b></td>
                <td className="num" style={r.delta === null ? null : { color: r.delta >= 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{moneyD(r.delta)}</td>
                <td className="num">{money(r.med)}</td><td className="num">{pct(r.win, 1)}</td>
                <td><Spark axis={axis || { total: 1, xOf: () => 0 }} points={axis ? r.points : []} color={r.delta !== null && r.delta < 0 ? 'var(--neg-ink)' : 'var(--accent)'} /></td>
                <td className="num"><b>{num(r.cur)}</b></td>
                <td className="num">{started ? <>{r.tieLive ? 'T' : ''}{r.rLive}<span className="tiny"> of {r.size}</span></> : '–'}</td>
                <td className="num">{started ? money(r.now) : '–'}</td>
                <td className="num">{num(r.toCome)}</td>
                <td className="num">{r.left}</td>
              </tr>))}</tbody>
          </table>
          {!shown.length && <div className="muted" style={{ padding: 12 }}>No teams match this filter.</div>}
        </div>
        <div className="tiny" style={{ marginTop: 8 }}>
          {snapshotCount(hist)} EV readings saved in this browser{Number.isFinite(firstT) ? `, from ${etLabel(firstT)}` : ''}. Live readings are only added when the live state changes; missing ones for finished sets of games are re-simulated using today's projections and injury inputs. Edits you make on the Inputs tab are included in later readings.{' '}
          <button type="button" className="linkbtn" onClick={() => { if (window.confirm('Delete all saved EV readings for this week?')) clearHistory(); }}>clear history</button>
        </div>
      </div>
    </div>
  );
}
