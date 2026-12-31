import React, { useMemo, useState } from 'react';
import { FORMATS } from '../lab/labData.js';
import { colorVar, money, num, pct, slotOfGame, SLOTS, poss, Poss } from '../util.js';
import { DOT_FIELD, PayoutCurve, Owners } from './charts.jsx';

const POS = ['QB', 'RB', 'WR', 'TE'];

// Everything about one team in the contest (defaults to yours): score profile, where its points come from,
// the full roster with projections / play chance / how often each player starts, stacks, and the
// payout-by-score curve. Pick any other team in the contest from the selector.
export default function TeamDetail({ data, result, slots, settings, setSettings, pins }) {
  const meIdx = result.teams.findIndex((t) => t.isMe);
  const [ti, setTi] = useState(meIdx);
  const r = result.teams[ti] || result.teams[meIdx];
  const fmt = FORMATS[data.meta.format];
  const lineup = data.pods[0].meta.lineup;
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const gameOf = (p) => data.games.find((g) => g.away === p.team || g.home === p.team);
  const effP = (id) => (settings.pPlay[id] !== undefined ? settings.pPlay[id] : byId.get(id).p);
  const you = r.isMe;
  const bigField = result.teams.length > DOT_FIELD;   // count every team that has him, this one included

  const members = r.members.map((m) => ({ ...m, p: byId.get(m.id), g: gameOf(byId.get(m.id)) }));
  const posRows = POS.map((pos) => {
    const ms = members.filter((m) => m.pos === pos);
    return { pos, n: ms.length, live: ms.filter((m) => effP(m.id) > 0).length, pts: ms.reduce((a, m) => a + m.avgContrib, 0) };
  });
  const totalPts = posRows.reduce((a, x) => a + x.pts, 0) || 1;
  // a locked player (final game, or a score typed on the Inputs tab) shows his actual points in place of the projection
  const actualOf = (id) => { const v = pins ? pins[id] : undefined; return v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v); };
  const anyFinal = members.some((m) => actualOf(m.id) !== null);
  const anyLive = members.some((m) => m.p && m.p.live && m.p.live.on);
  const sorted = [...members].sort((a, b) => POS.indexOf(a.pos) - POS.indexOf(b.pos) || b.avgContrib - a.avgContrib);
  const dead = members.filter((m) => effP(m.id) === 0);
  const slotPts = {}; SLOTS.forEach((s) => { slotPts[s] = 0; });
  members.forEach((m) => { const s = slotOfGame(m.g); if (s) slotPts[s] += m.avgContrib; });
  let cum = 0;

  const liveMembers = members.filter((m) => effP(m.id) > 0 && m.g);
  const byGame = {};
  liveMembers.forEach((m) => { (byGame[m.g.id] = byGame[m.g.id] || []).push(m); });
  const stacks = Object.entries(byGame).filter(([, l]) => l.length >= 2).map(([gid, l]) => {
    const g = data.games.find((x) => x.id === gid);
    const qb = l.find((m) => m.pos === 'QB');
    const mates = qb ? l.filter((m) => m.team === qb.team && m !== qb && (m.pos === 'WR' || m.pos === 'TE')) : [];
    const bring = qb ? l.filter((m) => m.team !== qb.team) : [];
    const teamsIn = new Set(l.map((m) => m.team));
    let kind = 'Same game';
    if (qb && mates.length && bring.length) kind = 'QB stack + bring-back'; else if (qb && mates.length) kind = 'QB stack'; else if (teamsIn.size === 1) kind = 'Same team';
    return { gid, g, l, kind, pts: l.reduce((a, m) => a + m.avgContrib, 0) };
  }).sort((a, b) => b.pts - a.pts);

  const top3 = [...members].sort((a, b) => b.avgContrib - a.avgContrib).slice(0, 3);
  const top3Share = top3.reduce((a, m) => a + m.avgContrib, 0) / (r.mean || 1);
  const qbs = members.filter((m) => m.pos === 'QB' && effP(m.id) > 0);
  const setPlay = (id, v) => setSettings((s) => { const pPlay = { ...s.pPlay }; if (v === null || v === byId.get(id).p) delete pPlay[id]; else pPlay[id] = v; return { ...s, pPlay }; });
  const color = colorVar(slots[r.name]);
  const bar = (x, total) => <div className="track" style={{ height: 10 }}><div className="fill" style={{ width: `${(x / total) * 100}%`, background: color }} /></div>;

  return (
    <div className="grid">
      <div className="card">
        <div className="controls" style={{ marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Team detail</h2>
          <label>Team: <select value={result.teams.indexOf(r)} onChange={(e) => setTi(+e.target.value)}>{result.teams.map((t, i) => <option key={t.name} value={i}>{t.name}{t.isMe ? ' (you)' : ''}</option>)}</select></label>
          <span className="muted">EV {money(r.ev)} · median {money(r.medPay)} · {pct(r.pWin)} to win</span>
        </div>
        <div className="kpis" style={{ marginBottom: 8 }}>
          <div className="kpi"><div className="l">Projected average</div><div className="v">{num(r.mean)}</div><div className="d">best-ball {fmt.name} points</div></div>
          <div className="kpi"><div className="l">Median</div><div className="v">{num(r.q[2], 0)}</div><div className="d">half of weeks above</div></div>
          <div className="kpi"><div className="l">Floor (10th pct.)</div><div className="v">{num(r.q10, 0)}</div><div className="d">1-in-10 weeks worse</div></div>
          <div className="kpi"><div className="l">Ceiling (90th pct.)</div><div className="v">{num(r.q90, 0)}</div><div className="d">1-in-10 weeks better</div></div>
          <div className="kpi"><div className="l">Volatility (std. dev.)</div><div className="v">{num(r.sd)}</div><div className="d">middle 50%: {num(r.q[1], 0)}–{num(r.q[3], 0)}</div></div>
        </div>
        <div className="chips">
          {fmt.thresholds.map((t, i) => <span className="chip" key={t}>Score <b>{t}+</b>: <b>{pct(r.pAbove[i], 0)}</b></span>)}
          <span className="chip">Winning takes ≈ <b>{num(result.bar.q[2], 0)}</b> (median winning score)</span>
        </div>
      </div>

      <div className="card">
        <h2>Roster</h2>
        <div className="cap">Proj = mean {fmt.name} points if he plays.{anyFinal ? <> A <b style={{ color: 'var(--final-ink)' }}>green</b> number is his actual score: his game is final (or you typed a score), so it replaces the projection.</> : null}{anyLive ? <> <b>So far</b> and <b>Live proj</b> show games in progress: points banked, plus the rest of his projection scaled for the drives his team has left, possession, field position and score.</> : null} <b>Plays %</b> is editable (shared with the Inputs tab; applies to every team). <b>In lineup</b> = share of simulations he lands in the best-ball lineup; <b>Avg pts</b> = what he adds on average, including weeks he sits. Lineup slots are chosen automatically: {lineup === 'sf' ? 'QB, 2 RB, 2 WR, TE, FLEX, SUPERFLEX' : 'QB, 2 RB, 3 WR, TE, FLEX'}.</div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Pos</th><th>Player</th><th>Game</th><th className="num">{anyFinal ? 'Proj / actual' : 'Proj'}</th>{anyLive && <th className="num" title="Fantasy points he has scored so far in a game in progress">So far</th>}{anyLive && <th className="num" title="Points so far + the rest of his projection, scaled for the drives his team has left, possession, field position and score (0 for a player who is out)">Live proj</th>}<th className="num">Plays %</th><th className="num">In lineup</th><th className="num">Avg pts counted</th><th>{bigField ? 'Rostered by' : 'Also on'}</th><th>Note</th></tr></thead>
            <tbody>{sorted.map((m) => {
              const pv = effP(m.id);
              const act = actualOf(m.id);
              const others = m.p.ownedBy.filter((n) => n !== r.name);
              return (
                <tr key={m.id} className={pv === 0 ? 'out' : ''}>
                  <td><span className={'pill pos-' + m.pos}>{m.pos}</span></td>
                  <td className="nm"><b>{m.name}</b> <span className="tiny">{m.team || 'no team'}</span></td>
                  <td className="tiny">{m.g ? `${m.p.home ? 'vs' : '@'} ${m.p.opp} · ${m.g.day} ${m.g.time.replace(' ET', '')}` : '–'}</td>
                  <td className="num">{act !== null ? <b style={{ color: 'var(--final-ink)' }} title="Actual score: this player's game is final">{num(act)}</b> : (m.p.mean ? num(m.p.mean) : '–')}</td>
                  {anyLive && <td className="num">{m.p.live ? num(m.p.live.off) : ''}</td>}
                  {anyLive && <td className="num">{m.p.live ? <b>{num(m.p.live.off + (m.p.live.has ? 1 : pv) * (m.p.mean || 0) * m.p.live.r * m.p.live.gs)}</b> : ''}</td>}
                  <td className="num"><input type="number" min="0" max="100" step="5" value={Math.round(pv * 100)} onChange={(e) => setPlay(m.id, e.target.value === '' ? null : Math.max(0, Math.min(100, +e.target.value)) / 100)} style={settings.pPlay[m.id] !== undefined ? { borderColor: 'var(--accent)' } : null} /></td>
                  <td className="num">{pct(m.startPct, 0)}</td>
                  <td className="num"><b>{num(m.avgContrib)}</b></td>
                  <td>{others.length ? <Owners names={bigField ? m.p.ownedBy : others} slots={slots} /> : <span className="tiny">unique</span>}</td>
                  <td className="tiny" style={{ maxWidth: 280 }}>{pv === 0 ? <span className="pill flag">OUT</span> : pv < 0.95 ? <span className="pill flag">{Math.round(pv * 100)}%</span> : null} {m.p.pNote || ''}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Where {poss(r)} points come from</h2>
          <div className="cap">Expected points counted in the best-ball lineup, by position (includes the FLEX{lineup === 'sf' ? ' and SUPERFLEX' : ''} slot).</div>
          <table className="tbl">
            <thead><tr><th>Pos</th><th className="num">Rostered</th><th className="num">Live</th><th>Share of points</th><th className="num">Exp. pts</th></tr></thead>
            <tbody>{posRows.map((x) => (
              <tr key={x.pos}><td><span className={'pill pos-' + x.pos}>{x.pos}</span></td><td className="num">{x.n}</td><td className="num">{x.live}</td>
                <td style={{ width: '38%' }}>{bar(x.pts, totalPts)}</td><td className="num"><b>{num(x.pts)}</b></td></tr>))}</tbody>
          </table>
        </div>
        <div className="card">
          <h2>When {poss(r)} points arrive</h2>
          <div className="cap">Expected lineup points by kickoff window. Early windows tell you how much is still live later.</div>
          <table className="tbl">
            <thead><tr><th>Window</th><th className="num">Exp. pts</th><th>Share</th><th className="num">Cumulative</th></tr></thead>
            <tbody>{SLOTS.map((s) => { cum += slotPts[s]; return (
              <tr key={s}><td>{s}</td><td className="num">{num(slotPts[s])}</td><td style={{ width: '38%' }}>{bar(slotPts[s], totalPts)}</td><td className="num">{pct(cum / totalPts, 0)}</td></tr>); })}</tbody>
          </table>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Payout by score</h2>
          <div className="cap">What {you ? 'you win' : `${r.name} wins`} on average, and at the median, for each final score of {you ? 'yours' : 'its own'}. The typical winning score is {num(result.bar.q[2], 0)}.</div>
          {r.payByScore ? <PayoutCurve team={r} result={result} color={color} /> : <div className="muted">In a field this big, the curve is only worked out for your own teams.</div>}
        </div>
        <div className="card">
          <h2>Construction &amp; stacks</h2>
          <ul style={{ margin: '4px 0 10px', paddingLeft: 18, lineHeight: 1.6 }}>
            {dead.length > 0 ? <li><b>{dead.length}</b> dead roster spot{dead.length > 1 ? 's' : ''} this week: {dead.map((m) => m.name).join(', ')}.</li> : <li>No dead roster spots this week.</li>}
            <li>{qbs.length} live QB{qbs.length === 1 ? '' : 's'}{qbs.length > 1 ? ` - the best one counts each week (${qbs.map((q) => `${q.name.split(' ').slice(-1)[0]} starts ${pct(q.startPct, 0)}`).join(', ')}).` : '. No backup if he sits.'}</li>
            <li>{Poss(r)} top 3 scorers supply {pct(top3Share, 0)} of the expected total ({top3.map((m) => m.name.split(' ').slice(-1)[0]).join(', ')}).</li>
          </ul>
          {stacks.length === 0 ? <div className="muted">No two live players in the same game.</div> : (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Game</th><th>Type</th><th>Players</th><th className="num">Exp. pts riding</th></tr></thead>
                <tbody>{stacks.map((s) => (
                  <tr key={s.gid}><td style={{ whiteSpace: 'nowrap' }}><b>{s.g.away}</b> @ <b>{s.g.home}</b> <span className="tiny">{s.g.day} {s.g.time.replace(' ET', '')}</span></td><td><span className={'pill' + (s.kind.startsWith('QB') ? ' pos-QB' : '')}>{s.kind}</span></td>
                    <td className="tiny">{s.l.map((m) => `${m.name} (${m.pos})`).join(', ')}</td><td className="num">{num(s.pts)}</td></tr>))}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
