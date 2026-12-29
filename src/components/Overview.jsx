import React, { useMemo, useState } from 'react';
import { BIG_FIELD, colorVar, money, moneyD, num, pct, ordinal, topTeams } from '../util.js';
import { PayoutTable } from './PayoutCharts.jsx';
import { DensityChart, Legend } from './charts.jsx';
import { swings } from './lev.js';
import { FORMATS, U } from '../lab/labData.js';
import TeamDetail from './TeamDetail.jsx';
import Standings from './Standings.jsx';
import PodOddsChart from './PodOddsChart.jsx';

function Delta({ cur, base }) {
  if (base === undefined || base === null || Math.abs(cur - base) < 0.005) return null;
  const d = cur - base;
  return <small style={{ color: d > 0 ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{d > 0 ? '▲' : '▼'}{money(Math.abs(d))}</small>;
}

export default function Overview({ data, result, baseline, slots, goTo, settings, setSettings, pins, liveMap, inPlay, games, hist, axis }) {
  const [active, setActive] = useState(null);
  const teams = result.teams;
  const meIdx = teams.findIndex((t) => t.isMe);
  const me = teams[meIdx];
  const size = me.podSize, share = me.evBase, big = size > BIG_FIELD;
  const nPlayers = data.teams[meIdx].players.length;
  const sorted = [...teams].sort((a, b) => b.ev - a.ev || b.mean - a.mean);
  const listed = big ? topTeams(sorted, 15) : sorted;                                   // big field: the best 15 and yours
  const drawn = useMemo(() => (big ? new Set(topTeams(result.teams, 5).map((t) => t.name)) : null), [result, big]);
  const legendTeams = drawn ? teams.filter((t) => drawn.has(t.name)) : teams;
  const rankOfMe = sorted.findIndex((t) => t.isMe) + 1;
  const base = (name) => (baseline ? baseline.teams.find((t) => t.name === name) : null);
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const sw = useMemo(() => swings(result.leverage[meIdx], byId), [result, meIdx, byId]);
  const maxBar = Math.max(0.01, share, ...teams.map((t) => t.ev)) * 1.02;

  const dead = data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.p === 0);
  const uncertain = data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.p > 0 && p.p < 0.95);
  const topSwing = [...sw].filter((s) => s.boomBust !== null && s.owners.includes(me.name)).sort((a, b) => Math.abs(b.boomBust) - Math.abs(a.boomBust)).slice(0, 3);
  const topRoot = [...sw].filter((s) => s.boomBust !== null && !s.owners.includes(me.name)).sort((a, b) => Math.abs(b.boomBust) - Math.abs(a.boomBust)).slice(0, 3);

  const meta = data.pods[0].meta;
  return (
    <div className="grid">
      <div className="controls" style={{ margin: 0 }}>
        <h2 style={{ margin: 0 }}>{meta.contestShort}</h2>
        <span className="pill">{FORMATS[data.meta.format].name}</span>
        <span className="pill">{size} teams</span>
        {share > 0 ? <span className="pill">1st pays {money(meta.payouts[0])}</span> : <span className="pill flag">no payouts: enter them on the Portfolio tab</span>}
        {meta.lineup === 'sf' && <span className="pill">superflex</span>}
      </div>
      <div className="kpis">
        <div className="kpi"><div className="l">Your expected payout (EV)</div><div className="v">{money(me.ev)} <Delta cur={me.ev} base={base(me.name)?.ev} /></div><div className="d">an equal share is {money(share)} · you rank {rankOfMe} of {size}</div></div>
        <div className="kpi"><div className="l">Your median payout</div><div className="v">{money(me.medPay)}</div><div className="d">best 1 in 10 weeks: {money(me.hiPay)} or more</div></div>
        <div className="kpi"><div className="l">Chance to win it</div><div className="v">{pct(me.pWin, big ? 2 : 1)}</div><div className="d">even odds are {pct(1 / size, big ? 2 : 1)} · average finish {num(me.expRank, big ? 0 : 1)}</div></div>
        <div className="kpi"><div className="l">Expected score</div><div className="v">{num(me.mean)}</div><div className="d">90% band {num(me.q[0], 0)}–{num(me.q[4], 0)}</div></div>
        <div className="kpi"><div className="l">Typical winning score</div><div className="v">{num(result.bar.q[2], 0)}</div><div className="d">middle 50%: {num(result.bar.q[1], 0)}–{num(result.bar.q[3], 0)}</div></div>
        <div className="kpi"><div className="l">Dead roster spots</div><div className="v">{dead.length}<span style={{ fontSize: 14, fontWeight: 400 }}> of {nPlayers}</span></div><div className="d">out / IR / not on a team</div></div>
      </div>

      <Standings data={data} result={result} pins={pins} liveMap={liveMap} inPlay={inPlay} settings={settings} games={games} />
      <PodOddsChart data={data} result={result} slots={slots} hist={hist} axis={axis} />

      <div className="grid g2">
        <div className="card">
          <h2>What you could win</h2>
          <div className="cap">Your chance of each payout across {result.N.toLocaleString()} simulated Week {U.meta.week} slates. EV <b>{money(me.ev)}</b> is every payout times its chance, added up; the highlighted row holds the median, <b>{money(me.medPay)}</b>.</div>
          <PayoutTable team={me} />
        </div>
        <div className="card">
          <h2>Expected payout by team</h2>
          <div className="cap">Dashed line = an equal share of the prizes ({money(share)}).{listed.length < size ? ` Showing the best 15 of ${size} teams and yours.` : ''}</div>
          <div className="rows">
            {listed.map((t) => {
              const b = base(t.name);
              return (
                <div key={t.name} className={'row' + (t.isMe ? ' me' : '')}>
                  <div className="name"><span className="dot" style={{ background: colorVar(slots[t.name]) }} /><span>{t.name}{t.isMe ? ' (you)' : ''}</span></div>
                  <div className="track">
                    <div className="fill" style={{ width: `${(t.ev / maxBar) * 100}%`, background: colorVar(slots[t.name]) }} />
                    <div className="refline" style={{ left: `${(share / maxBar) * 100}%` }} />
                  </div>
                  <div className="val">{money(t.ev)}<Delta cur={t.ev} base={b?.ev} /></div>
                </div>
              );
            })}
          </div>
          {baseline && <div className="tiny" style={{ marginTop: 8 }}>▲▼ = change vs. the built-in projections with no edits.</div>}
        </div>
      </div>

      <div className="card">
        <h2>Where each team is likely to finish</h2>
        <div className="cap">{big ? `EV, median and finish for the best 15 teams and yours.` : 'Chance of each finishing place, with what it pays.'}</div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Team</th>{!big && Array.from({ length: size }, (_, i) => <th key={i} className="num">{ordinal(i + 1)}<div className="tiny">{money((meta.payouts || [])[i] || 0)}</div></th>)}<th className="num">EV</th><th className="num">Median</th>{big && <th className="num">P(win)</th>}{big && <th className="num">Avg finish</th>}<th className="num">Avg score</th></tr></thead>
            <tbody>
              {listed.map((t) => (
                <tr key={t.name}>
                  <td style={{ whiteSpace: 'nowrap' }}><span className="dot" style={{ background: colorVar(slots[t.name]), marginRight: 6 }} />{t.isMe ? <b>{t.name}</b> : t.name}</td>
                  {!big && t.rankDist.map((v, r) => (
                    <td key={r} className="heat" style={{ background: `color-mix(in srgb, var(--seq-400) ${Math.min(100, v * 220)}%, transparent)`, color: v > 0.3 ? '#fff' : 'inherit' }}>{(v * 100).toFixed(0)}%</td>
                  ))}
                  <td className="num"><b>{money(t.ev)}</b></td><td className="num">{money(t.medPay)}</td>
                  {big && <td className="num">{pct(t.pWin, 2)}</td>}{big && <td className="num">{num(t.expRank, 0)}</td>}
                  <td className="num">{num(t.mean)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Score distributions</h2>
        <div className="cap">Best-ball team score for each entry across all simulations. Shaded band = the middle half of outcomes for the winning score.{drawn ? ' Drawn for you and the best teams by EV.' : ''} Hover for P(score ≥ x).</div>
        <DensityChart result={result} slots={slots} active={active} setActive={setActive} show={drawn} />
        <Legend teams={legendTeams} slots={slots} active={active} setActive={setActive} />
      </div>

      <div className="card">
        <h2>What matters for you</h2>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
          <li>Your EV is <b>{money(me.ev)}</b> ({rankOfMe === 1 ? 'best' : `#${rankOfMe}`} of {size}; an equal share is {money(share)}) and your median payout <b>{money(me.medPay)}</b>, averaging <b>{num(me.mean)}</b> pts against a typical winning score of <b>{num(result.bar.q[2], 0)}</b>.</li>
          {dead.length > 0 && <li><b>{dead.length}</b> of your {nPlayers} roster spots are dead this week: {dead.map((p) => p.name).join(', ')}. You have {data.teams[meIdx].players.map((q) => byId.get(q.id)).filter((p) => p.pos === 'WR' && p.p > 0).length} live WRs for the WR slots + flex.</li>}
          {uncertain.length > 0 && <li>Uncertain status on your roster: {uncertain.map((p) => `${p.name} (${Math.round(p.p * 100)}%)`).join(', ')}. See the <a href="#" onClick={(e) => { e.preventDefault(); goTo('leverage'); }}>Leverage</a> view for what each outcome does to your EV.</li>}
          {topSwing.length > 0 && <li>Your biggest swing players: {topSwing.map((s) => `${s.name} (${moneyD(s.boomBust)} of EV, boom vs. bust)`).join(' · ')}.</li>}
          {topRoot.length > 0 && <li>Biggest outside-the-roster swing: {topRoot.map((s) => `${s.name} (${s.boomBust < 0 ? 'root against' : 'root for'}, ${moneyD(s.boomBust)})`).join(' · ')}.</li>}
        </ul>
      </div>

      <TeamDetail data={data} result={result} slots={slots} settings={settings} setSettings={setSettings} pins={pins} />
    </div>
  );
}
