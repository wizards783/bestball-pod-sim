import React, { useMemo, useState } from 'react';
import { colorVar, num, pct, pp, ordinal, cutName } from '../util.js';
import { DensityChart, Legend } from './charts.jsx';
import { swings } from './lev.js';
import { FORMATS, U } from '../lab/labData.js';
import TeamDetail from './TeamDetail.jsx';
import Standings from './Standings.jsx';
import PodOddsChart from './PodOddsChart.jsx';

function Delta({ cur, base, unit = 'pp' }) {
  if (base === undefined || base === null || Math.abs(cur - base) < 0.0005) return null;
  const d = cur - base;
  return <small style={{ color: d > 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{d > 0 ? '▲' : '▼'}{Math.abs(d * 100).toFixed(1)}</small>;
}

export default function Overview({ data, result, baseline, slots, goTo, settings, setSettings, pins, liveMap, inPlay, games, hist, axis }) {
  const [active, setActive] = useState(null);
  const teams = result.teams;
  const meIdx = teams.findIndex((t) => t.isMe);
  const me = teams[meIdx];
  const k = me.k, size = me.podSize, neutral = k / size;
  const nPlayers = data.teams[meIdx].players.length;
  const sorted = [...teams].sort((a, b) => b.pAdv - a.pAdv);
  const rankOfMe = sorted.findIndex((t) => t.isMe) + 1;
  const base = (name) => (baseline ? baseline.teams.find((t) => t.name === name) : null);
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const sw = useMemo(() => swings(result.leverage[meIdx], byId), [result, meIdx, byId]);
  const maxBar = Math.max(0.6, ...teams.map((t) => t.pAdv)) * 1.02;

  const dead = data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.p === 0);
  const uncertain = data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.p > 0 && p.p < 0.95);
  const topSwing = [...sw].filter((s) => s.boomBust !== null && s.owners.includes(me.name)).sort((a, b) => Math.abs(b.boomBust) - Math.abs(a.boomBust)).slice(0, 3);
  const topRoot = [...sw].filter((s) => s.boomBust !== null && !s.owners.includes(me.name)).sort((a, b) => Math.abs(b.boomBust) - Math.abs(a.boomBust)).slice(0, 3);

  const meta = data.pods[0].meta;
  return (
    <div className="grid">
      <div className="controls" style={{ margin: 0 }}>
        <h2 style={{ margin: 0 }}>{meta.contestShort} · pod {meta.podNo}</h2>
        <span className="pill">{FORMATS[data.meta.format].name}</span>
        <span className="pill">{size} teams · {k === 1 ? 'winner advances' : `top ${k} advance`}</span>
        {meta.lineup === 'sf' && <span className="pill">superflex</span>}
      </div>
      <div className="kpis">
        <div className="kpi"><div className="l">Your chance to {k === 1 ? 'win the pod (advance)' : `advance (top ${k})`}</div><div className="v">{pct(me.pAdv)} <Delta cur={me.pAdv} base={base(me.name)?.pAdv} /></div><div className="d">Neutral odds are {pct(neutral)} · you rank {rankOfMe} of {size}</div></div>
        {k === 1
          ? <div className="kpi"><div className="l">Expected finish</div><div className="v">{num(me.expRank)}<span style={{ fontSize: 14, fontWeight: 400 }}> of {size}</span></div><div className="d">average place · neutral is {num((size + 1) / 2)}</div></div>
          : <div className="kpi"><div className="l">Chance to win the pod</div><div className="v">{pct(me.pWin)} <Delta cur={me.pWin} base={base(me.name)?.pWin} /></div><div className="d">Neutral odds are {pct(1 / size)}</div></div>}
        <div className="kpi"><div className="l">Expected score</div><div className="v">{num(me.mean)}</div><div className="d">90% band {num(me.q[0], 0)}–{num(me.q[4], 0)}</div></div>
        <div className="kpi"><div className="l">{cutName(k)} score to beat</div><div className="v">{num(result.bar.q[2], 0)}</div><div className="d">middle 50%: {num(result.bar.q[1], 0)}–{num(result.bar.q[3], 0)}</div></div>
        <div className="kpi"><div className="l">Dead roster spots</div><div className="v">{dead.length}<span style={{ fontSize: 14, fontWeight: 400 }}> of {nPlayers}</span></div><div className="d">out / IR / not on a team</div></div>
      </div>

      <Standings data={data} result={result} pins={pins} liveMap={liveMap} inPlay={inPlay} settings={settings} games={games} />
      <PodOddsChart data={data} result={result} slots={slots} hist={hist} axis={axis} />

      <div className={'grid' + (size > 6 ? '' : ' g2')}>
        <div className="card">
          <h2>Chance to {k === 1 ? 'win the pod' : `finish top ${k}`}</h2>
          <div className="cap">{result.N.toLocaleString()} simulated Week {U.meta.week} slates. Dashed line = {k}-in-{size} (what a coin-flip pod would give each team).</div>
          <div className="rows">
            {sorted.map((t) => {
              const b = base(t.name);
              return (
                <div key={t.name} className={'row' + (t.isMe ? ' me' : '')}>
                  <div className="name"><span className="dot" style={{ background: colorVar(slots[t.name]) }} /><span>{t.name}{t.isMe ? ' (you)' : ''}</span></div>
                  <div className="track">
                    <div className="fill" style={{ width: `${(t.pAdv / maxBar) * 100}%`, background: colorVar(slots[t.name]) }} />
                    <div className="refline" style={{ left: `${(neutral / maxBar) * 100}%` }} />
                  </div>
                  <div className="val">{pct(t.pAdv)}<Delta cur={t.pAdv} base={b?.pAdv} /></div>
                </div>
              );
            })}
          </div>
          {baseline && <div className="tiny" style={{ marginTop: 8 }}>▲▼ = change vs. baseline run (percentage points).</div>}
        </div>

        <div className="card">
          <h2>Where each team is likely to finish</h2>
          <div className="cap">Probability of each finishing place. {k === 1 ? 'Only the winner advances.' : `Top ${k} advance.`}</div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Team</th>{Array.from({ length: size }, (_, i) => i + 1).map((r) => <th key={r} className="num">{ordinal(r)}</th>)}<th className="num">Advance</th><th className="num">Avg score</th></tr></thead>
              <tbody>
                {sorted.map((t) => (
                  <tr key={t.name}>
                    <td style={{ whiteSpace: 'nowrap' }}><span className="dot" style={{ background: colorVar(slots[t.name]), marginRight: 6 }} />{t.isMe ? <b>{t.name}</b> : t.name}</td>
                    {t.rankDist.map((v, r) => (
                      <td key={r} className="heat" style={{ background: `color-mix(in srgb, var(--seq-400) ${Math.min(100, v * 220)}%, transparent)`, color: v > 0.3 ? '#fff' : 'inherit', borderLeft: r === k ? '2px solid var(--border)' : undefined }}>{(v * 100).toFixed(0)}%</td>
                    ))}
                    <td className="num"><b>{pct(t.pAdv)}</b></td>
                    <td className="num">{num(t.mean)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Score distributions</h2>
        <div className="cap">Best-ball team score for each entry across all simulations. Shaded band = the middle half of outcomes for the {cutName(k).toLowerCase()} score you need to clear. Hover for P(score ≥ x).</div>
        <DensityChart result={result} slots={slots} active={active} setActive={setActive} />
        <Legend teams={teams} slots={slots} active={active} setActive={setActive} />
      </div>

      <div className="card">
        <h2>What matters for you</h2>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
          <li>You're <b>{pct(me.pAdv)}</b> to advance ({rankOfMe === 1 ? 'best' : `#${rankOfMe}`} in the pod; neutral is {pct(neutral)}), averaging <b>{num(me.mean)}</b> pts against a typical {cutName(k).toLowerCase()} score of <b>{num(result.bar.q[2], 0)}</b>.</li>
          {dead.length > 0 && <li><b>{dead.length}</b> of your {nPlayers} roster spots are dead this week: {dead.map((p) => p.name).join(', ')}. You have {data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.pos === 'WR' && p.p > 0).length} live WRs for the WR slots + flex.</li>}
          {uncertain.length > 0 && <li>Uncertain status on your roster: {uncertain.map((p) => `${p.name} (${Math.round(p.p * 100)}%)`).join(', ')}. See the <a href="#" onClick={(e) => { e.preventDefault(); goTo('leverage'); }}>Leverage</a> view for what each outcome does to your odds.</li>}
          {topSwing.length > 0 && <li>Your biggest swing players: {topSwing.map((s) => `${s.name} (${pp(s.boomBust)} pp of advance odds, boom vs. bust)`).join(' · ')}.</li>}
          {topRoot.length > 0 && <li>Biggest outside-the-roster swing: {topRoot.map((s) => `${s.name} (${s.boomBust < 0 ? 'root against' : 'root for'}, ${pp(s.boomBust)})`).join(' · ')}.</li>}
        </ul>
      </div>

      <TeamDetail data={data} result={result} slots={slots} settings={settings} setSettings={setSettings} pins={pins} />
    </div>
  );
}
