import React, { useMemo, useState } from 'react';
import { colorVar, num, pct, slotOfGame, SLOTS, poss, Poss, advVerb, cutName } from '../util.js';
import { AdvanceCurve, Owners } from './charts.jsx';

export default function TeamView({ data, result, slots }) {
  const meIdx = result.teams.findIndex((t) => t.isMe);
  const [ti, setTi] = useState(meIdx);
  const team = result.teams[ti];
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const gameByTeam = useMemo(() => { const m = {}; data.games.forEach((g) => { m[g.away] = g; m[g.home] = g; }); return m; }, [data]);
  const rows = team.members.map((m) => ({ ...m, p: byId.get(m.id), g: gameByTeam[byId.get(m.id).team] }));
  const order = { QB: 0, RB: 1, WR: 2, TE: 3 };
  rows.sort((a, b) => order[a.pos] - order[b.pos] || b.avgContrib - a.avgContrib);

  // when do the points arrive?
  const slotPts = {}; SLOTS.forEach((s) => { slotPts[s] = 0; });
  rows.forEach((r) => { const s = slotOfGame(r.g); if (s) slotPts[s] += r.avgContrib; });
  const totalPts = Object.values(slotPts).reduce((a, b) => a + b, 0) || 1;
  let cum = 0;

  return (
    <div className="grid">
      <div className="controls">
        <label>Team: <select value={ti} onChange={(e) => setTi(+e.target.value)}>{result.teams.map((t, i) => <option key={t.name} value={i}>{t.name}{t.isMe ? ' (you)' : ''}</option>)}</select></label>
        <span className="muted">{pct(team.pAdv)} to {advVerb(team.k)} · {pct(team.pWin)} to win · avg {num(team.mean)} (sd {num(team.sd)})</span>
      </div>

      <div className="card">
        <h2>Roster, as the simulator sees it</h2>
        <div className="cap">Proj = mean {data.meta.format === 'ud' ? 'Underdog (half-PPR, no bonus)' : 'DraftKings'} points if he plays. Counted = share of simulations where he lands in the best-ball lineup; Avg pts = what he adds to your total on average (includes weeks he sits). Lineup slots are chosen automatically: {data.pods[0].meta.lineup === 'sf' ? 'QB, 2 RB, 2 WR, TE, FLEX, SUPERFLEX' : 'QB, 2 RB, 3 WR, TE, FLEX'}.</div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Pos</th><th>Player</th><th>Game</th><th className="num">Proj</th><th className="num">Plays</th><th className="num">In lineup</th><th className="num">Avg pts counted</th><th>Also on</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const others = r.p.ownedBy.filter((n) => n !== team.name);
                return (
                  <tr key={r.id} className={r.p.p === 0 ? 'out' : ''}>
                    <td><span className={'pill pos-' + r.pos}>{r.pos}</span></td>
                    <td className="nm"><b>{r.name}</b> <span className="tiny">{r.team}</span></td>
                    <td className="tiny">{r.g ? `${r.p.home ? 'vs' : '@'} ${r.p.opp} · ${r.g.day} ${r.g.time.replace(' ET', '')}` : '–'}</td>
                    <td className="num">{r.p.mean ? num(r.p.mean) : '–'}</td>
                    <td className="num">{pct(r.playPct, 0)}</td>
                    <td className="num">{pct(r.startPct, 0)}</td>
                    <td className="num"><b>{num(r.avgContrib)}</b></td>
                    <td>{others.length ? <Owners names={others} slots={slots} /> : <span className="tiny">unique</span>}</td>
                    <td className="tiny" style={{ maxWidth: 300 }}>{r.p.p === 0 ? <span className="pill flag">OUT</span> : r.p.p < 0.95 ? <span className="pill flag">{Math.round(r.p.p * 100)}%</span> : null} {r.p.pNote}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Score needed to advance</h2>
          <div className="cap">{Poss(team)} chance to {advVerb(team.k)} given {team.isMe ? 'your' : 'its'} own final score. The curve is steep around the {cutName(team.k).toLowerCase()} bar ({num(result.bar.q[2], 0)}).</div>
          <AdvanceCurve team={team} result={result} color={colorVar(slots[team.name])} />
        </div>
        <div className="card">
          <h2>When {poss(team)} points arrive</h2>
          <div className="cap">Expected points counted toward the lineup, by kickoff window. Early windows tell you how much is still live later.</div>
          <table className="tbl">
            <thead><tr><th>Window</th><th className="num">Exp. pts</th><th>Share</th><th className="num">Cumulative</th></tr></thead>
            <tbody>
              {SLOTS.map((s) => { cum += slotPts[s]; return (
                <tr key={s}><td>{s}</td><td className="num">{num(slotPts[s])}</td>
                  <td style={{ width: '40%' }}><div className="track" style={{ height: 10 }}><div className="fill" style={{ width: `${(slotPts[s] / totalPts) * 100}%`, background: colorVar(slots[team.name]) }} /></div></td>
                  <td className="num">{pct(cum / totalPts, 0)}</td></tr>
              ); })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
