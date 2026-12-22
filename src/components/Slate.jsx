import React, { useMemo, useState } from 'react';
import { colorVar, num, pp, poss, Poss } from '../util.js';
import { Owners } from './charts.jsx';
import { swings } from './lev.js';

const tier = (v) => { const a = Math.abs(v) * 100; return a >= 10 ? 'Big' : a >= 4 ? 'Medium' : 'Small'; };

function RootList({ title, items, maxAbs, sign, teamName, slots }) {
  return (
    <div>
      <div className="swhead" style={{ marginBottom: 4 }}>{title}</div>
      {items.length === 0 && <div className="tiny">Nothing meaningful here.</div>}
      {items.map((s) => {
        const w = (Math.abs(s.eff) / maxAbs) * 100;
        return (
          <div className="gdrow" key={s.id}>
            <div className="who">
              <div className="l1"><span className={'pill pos-' + s.pos}>{s.pos}</span>{s.name}<Owners names={s.owners} slots={slots} /></div>
              <div className="l2">{s.p.team}{s.owners.includes(teamName) ? ' · yours' : ' · rival'}{s.pOut > 0.02 ? ` · ${Math.round(s.pOut * 100)}% out` : ''}</div>
            </div>
            <div className="gdbar" role="img" aria-label={`${s.name}: ${tier(s.eff)} rooting interest, ${pp(s.eff)} percentage points`}>
              <div className={sign > 0 ? 'pos' : 'neg'} style={{ width: `${w}%` }} />
            </div>
            <div className={'num ' + (sign > 0 ? 'pos-t' : 'neg-t')} style={{ textAlign: 'right', fontWeight: 600 }}>{pp(s.eff)}</div>
            <div className="tiny" style={{ textAlign: 'right' }}>{tier(s.eff)}</div>
          </div>
        );
      })}
    </div>
  );
}

export default function Slate({ data, result, slots }) {
  const meIdx = result.teams.findIndex((t) => t.isMe);
  const [ti, setTi] = useState(meIdx);
  const [open, setOpen] = useState(null);
  const target = result.teams[ti];
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const cell = useMemo(() => {
    const m = {};
    result.teams.forEach((t) => t.members.forEach((r) => {
      const p = byId.get(r.id);
      const g = data.games.find((g) => g.away === p.team || g.home === p.team);
      if (!g) return;
      const k = t.name + '|' + g.id;
      m[k] = m[k] || { pts: 0, n: 0, names: [] };
      if (p.p > 0) { m[k].n++; m[k].names.push(p.name); }
      m[k].pts += r.avgContrib;
    }));
    return m;
  }, [data, result, byId]);
  const maxPts = Math.max(...Object.values(cell).map((c) => c.pts), 1);

  // rooting interests for the selected team, grouped by game
  const sw = useMemo(() => swings(result.leverage[ti], byId).filter((s) => s.boomBust !== null && s.p && s.pOut < 0.95).map((s) => ({ ...s, eff: s.boomBust * (1 - s.pOut) })), [result, ti, byId]);
  const byGame = useMemo(() => {
    const m = {};
    data.games.forEach((g) => { m[g.id] = []; });
    sw.forEach((s) => { const g = data.games.find((g) => g.away === s.p.team || g.home === s.p.team); if (g) m[g.id].push(s); });
    return m;
  }, [sw, data]);
  const stake = (id) => byGame[id].reduce((a, s) => a + Math.abs(s.eff), 0);
  const maxStake = Math.max(...data.games.map((g) => stake(g.id)), 0.01);
  const maxAbs = Math.max(0.01, ...sw.map((s) => Math.abs(s.eff)));
  const cols = 6 + result.teams.length;

  const toggle = (id) => setOpen((o) => (o === id ? null : id));

  return (
    <div className="grid">
      <div className="controls">
        <label>Rooting interests for: <select value={ti} onChange={(e) => setTi(+e.target.value)}>{result.teams.map((t, i) => <option key={t.name} value={i}>{t.name}{t.isMe ? ' (you)' : ''}</option>)}</select></label>
        <span className="tiny">Click any game to expand.</span>
      </div>
      <div className="card">
        <h2>Slate map</h2>
        <div className="cap">Expected lineup points each team has riding on every game (live players in parentheses). "Stake" = how much this game can move {poss(target)} advance odds (sum of the swings of every player in it). Lines are DraftKings (via ESPN); times ET.</div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th></th><th>Kickoff</th><th>Game</th><th className="num">Line</th><th className="num">Total</th><th style={{ minWidth: 110 }}>{target.isMe ? 'Your' : target.name.slice(0, 14)} stake</th>{result.teams.map((t) => <th key={t.name} className="num" style={{ whiteSpace: 'normal', fontSize: 11, minWidth: 74 }}><span className="dot" style={{ background: colorVar(slots[t.name]), marginRight: 4 }} />{t.name}</th>)}</tr></thead>
          <tbody>{data.games.map((g) => {
            const isOpen = open === g.id;
            const items = byGame[g.id];
            const forL = items.filter((s) => s.eff > 0).sort((a, b) => b.eff - a.eff).filter((s) => Math.abs(s.eff) >= 0.005);
            const againstL = items.filter((s) => s.eff < 0).sort((a, b) => a.eff - b.eff).filter((s) => Math.abs(s.eff) >= 0.005);
            return (
              <React.Fragment key={g.id}>
                <tr className={'gamerow' + (isOpen ? ' open' : '')} tabIndex={0} role="button" aria-expanded={isOpen} onClick={() => toggle(g.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(g.id); } }}>
                  <td className="chev">{isOpen ? '▾' : '▸'}</td>
                  <td className="tiny" style={{ whiteSpace: 'nowrap' }}>{g.day} {g.time.replace(' ET', '')}</td><td style={{ whiteSpace: 'nowrap' }}><b>{g.away}</b> @ <b>{g.home}</b></td>
                  <td className="num">{g.fav ? `${g.fav} ${g.spread}` : '–'}</td><td className="num">{g.total ?? '–'}</td>
                  <td><div className="track" style={{ height: 10 }}><div className="fill" style={{ width: `${(stake(g.id) / maxStake) * 100}%`, background: colorVar(slots[target.name]) }} /></div></td>
                  {result.teams.map((t) => { const c = cell[t.name + '|' + g.id]; return c && c.n > 0 ?
                    <td key={t.name} className="heat" title={c.names.join(', ')} style={{ background: `color-mix(in srgb, var(--seq-400) ${(c.pts / maxPts) * 100}%, transparent)`, color: c.pts / maxPts > 0.55 ? '#fff' : 'inherit' }}>{num(c.pts)} <span style={{ opacity: .75 }}>({c.n})</span></td> :
                    <td key={t.name} className="heat muted">·</td>; })}
                </tr>
                {isOpen && (
                  <tr className="gamedetail"><td colSpan={cols}><div style={{ position: 'sticky', left: 0, width: 'min(1100px, calc(100vw - 110px))' }}>
                    <div className="gdhead"><b>{g.away} @ {g.home}</b> · {g.day} {g.time} · {g.fav ? `${g.fav} ${g.spread}, total ${g.total}` : 'no line yet'} · {Poss(target)} stake: <b>{(stake(g.id) * 100).toFixed(0)} pp</b> combined swing of advance odds across every player in the game</div>
                    <div className="two-col">
                      <RootList title="Root FOR (his big game raises your odds)" items={forL} maxAbs={maxAbs} sign={1} teamName={target.name} slots={slots} />
                      <RootList title="Root AGAINST (his big game lowers your odds)" items={againstL} maxAbs={maxAbs} sign={-1} teamName={target.name} slots={slots} />
                    </div>
                    <div className="tiny" style={{ marginTop: 8 }}>Value = {poss(target)} advance probability when the player has a boom game (top third of his outcomes) minus when he busts (bottom third), in percentage points, weighted by his chance to play (a doubtful player's swing counts for less). Bars are scaled to the biggest swing on the whole slate ({(maxAbs * 100).toFixed(0)} pp), so they compare across games. Big ≥ 10 pp, Medium 4–10, Small &lt; 4. Players who are almost surely out, or under 0.5 pp, are hidden.</div>
                  </div></td></tr>
                )}
              </React.Fragment>
            );
          })}</tbody>
        </table></div>
      </div>
    </div>
  );
}
