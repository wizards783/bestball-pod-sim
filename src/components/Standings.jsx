import React, { useMemo, useState } from 'react';
import { BIG_FIELD, money, num, pct } from '../util.js';
import { payAt } from '../lab/payouts.js';
import { bestBallPoints, playersLeft, rankPod } from '../lab/standings.js';
import { engineSettings } from '../lab/labData.js';

// Contest standings: best-ball points banked so far (live) next to the simulated final score (projected). Sort by either; both always show.
export default function Standings({ data, result, pins, liveMap, inPlay, settings, games }) {
  const [key, setKey] = useState('live');
  const [all, setAll] = useState(false);
  const meta = data.pods[0].meta, k = meta.k, sf = meta.lineup === 'sf';
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const ptsOf = (id) => { const a = pins && pins[id]; if (a !== undefined && a !== null && a !== '' && !Number.isNaN(Number(a))) return Number(a); const l = liveMap && liveMap[id]; return l ? l.off : 0; };

  const rows = useMemo(() => {
    const { pPlay, mean } = engineSettings(data.meta.format, settings);
    const names = (ids) => ids.map((id) => byId.get(id).name);
    const left = data.teams.map((t) => playersLeft(t.players.map((q) => q.id), { byId, pins, liveMap, games, pPlay, mean }));
    const base = result.teams.map((t, i) => ({
      name: t.name, isMe: t.isMe, mine: t.mine, proj: t.mean, ev: t.ev, med: t.medPay, win: t.pWin,
      cur: bestBallPoints(data.teams[i].players.map((q) => { const p = byId.get(q.id); return { pos: p ? p.pos : '', pts: ptsOf(q.id) }; }), sf),
      playing: names(left[i].playing), yet: names(left[i].yet),
    }));
    const rk = rankPod(base, k);
    const level = new Map(); rk.forEach((r) => level.set(r.rLive, (level.get(r.rLive) || 0) + 1));
    return base.map((r, i) => ({ ...r, ...rk[i], now: payAt(meta.payouts, rk[i].rLive, level.get(rk[i].rLive)) }));
  }, [data, result, pins, liveMap, byId, k, sf, settings, games]);

  const ranked = [...rows].sort((a, b) => (key === 'live' ? a.rLive - b.rLive || b.proj - a.proj : key === 'ev' ? b.ev - a.ev : a.rProj - b.rProj || b.cur - a.cur)).map((r, i) => ({ ...r, pos: i }));
  const big = ranked.length > BIG_FIELD;
  // big field: the top 15, and each of your teams with its neighbours
  const shown = !big || all ? ranked : ranked.filter((r) => r.pos < 15 || ranked.slice(Math.max(0, r.pos - 2), r.pos + 3).some((x) => x.mine || x.isMe));
  const started = rows.some((r) => r.cur > 0), lead = Math.max(...rows.map((r) => r.cur));
  const mk = (id, label, title) => <button key={id} aria-pressed={key === id} title={title} onClick={() => setKey(id)}>{label}</button>;
  const sortMark = (id) => (key === id ? ' ↓' : '');

  return (
    <div className="card">
      <div className="controls" style={{ marginTop: 0 }}>
        <h2 style={{ margin: 0 }}>Standings</h2>
        {inPlay ? <span className="pill flag">LIVE</span> : null}
        <div className="seg" role="group" aria-label="Sort standings by">
          {mk('live', 'Live points', 'Rank by best-ball points scored so far')}
          {mk('proj', 'Projected points', 'Rank by the simulated final score')}
          {mk('ev', 'EV', 'Rank by expected payout')}
        </div>
      </div>
      <div className="cap">
        <b>Live</b> = the best-ball lineup of the points each team has already banked (final scores plus games in progress). <b>Projected</b> = the average final score in the simulation, which includes the in-game projections.{' '}
        <b>Pays now</b> = the payout if it ended at the live places. <b>EV</b> and <b>Median</b> = the average and the middle payout across the simulated weeks. <b>Playing now</b> = players whose game is in progress; <b>Left to play</b> = players whose game hasn't started. Both skip anyone projected for 0; hover for names.
        {started ? null : ' No points yet: nothing has been played.'}
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr>
            <th className="num">#</th><th>Team</th>
            <th className="num">Live pts{sortMark('live')}</th><th className="num">Live rank</th><th className="num" title="Points behind the live leader">Behind 1st</th><th className="num" title="Payout if it ended at the live places">Pays now</th>
            <th className="num" title="Players projected for more than 0 points whose game is in progress">Playing now</th>
            <th className="num" title="Players projected for more than 0 points whose game hasn't started">Left to play</th>
            <th className="num">Proj. pts{sortMark('proj')}</th><th className="num">Proj. rank</th><th className="num">EV{sortMark('ev')}</th><th className="num">Median</th><th className="num">P(win)</th>
          </tr></thead>
          <tbody>{shown.map((r, i) => (
            <tr key={r.name} className={r.isMe ? 'sel' : ''} style={i + 1 < shown.length && shown[i + 1].pos > r.pos + 1 ? { borderBottom: '2px dashed var(--text-secondary)' } : null}>
              <td className="num tiny">{r.pos + 1}</td>
              <td><b>{r.name}</b>{r.isMe ? <span className="tiny"> (you)</span> : null}</td>
              <td className="num"><b style={key === 'live' ? null : { fontWeight: 500 }}>{num(r.cur)}</b></td>
              <td className="num">{r.tieLive ? 'T' : ''}{r.rLive}</td>
              <td className="num">{!started ? '–' : r.cur >= lead - 1e-9 ? 'leader' : `−${(lead - r.cur).toFixed(1)}`}</td>
              <td className="num">{started ? money(r.now) : '–'}</td>
              <td className="num" title={liveMap ? r.playing.join(', ') || 'Nobody playing right now' : 'In-game tracking is off or still loading'}>{liveMap ? r.playing.length : '–'}</td>
              <td className="num" title={r.yet.join(', ') || 'Nobody left to play'}>{r.yet.length}</td>
              <td className="num"><b style={key === 'proj' ? null : { fontWeight: 500 }}>{num(r.proj)}</b></td>
              <td className="num">{r.rProj}</td>
              <td className="num"><b style={key === 'ev' ? null : { fontWeight: 500 }}>{money(r.ev)}</b></td><td className="num">{money(r.med)}</td><td className="num">{pct(r.win, 1)}</td>
            </tr>))}</tbody>
        </table>
      </div>
      {big && <button type="button" className="linkbtn" style={{ marginTop: 6 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${ranked.length} teams`}</button>}
    </div>
  );
}
