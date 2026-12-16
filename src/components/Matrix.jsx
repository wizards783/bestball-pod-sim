import React, { useMemo, useState } from 'react';
import { colorVar, pct } from '../util.js';

export default function Matrix({ data, result, slots }) {
  const teams = result.teams;
  const [hov, setHov] = useState(null);
  const overlap = useMemo(() => {
    const sets = data.teams.map((t) => new Set(t.players.map((p) => p.id)));
    const byId = new Map(data.players.map((p) => [p.id, p]));
    return sets.map((a, i) => sets.map((b, j) => { if (i === j) return null; const sh = [...a].filter((x) => b.has(x)); return { n: sh.length, live: sh.filter((x) => byId.get(x).p > 0).map((x) => byId.get(x).name) }; }));
  }, [data]);
  return (
    <div className="grid">
      <div className="card">
        <h2>Head-to-head</h2>
        <div className="cap">Chance the <b>row</b> team outscores the <b>column</b> team. Useful for the fight to advance: the teams you most often lose to are the ones you need to leapfrog.</div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th></th>{teams.map((t) => <th key={t.name} className="num" style={{ textAlign: 'center', whiteSpace: 'normal', fontSize: 11 }}><span className="dot" style={{ background: colorVar(slots[t.name]), marginRight: 4 }} />{t.name}</th>)}</tr></thead>
          <tbody>{teams.map((r, i) => (
            <tr key={r.name}><td><span className="dot" style={{ background: colorVar(slots[r.name]), marginRight: 6 }} />{r.isMe ? <b>{r.name}</b> : r.name}</td>
              {teams.map((c, j) => { const v = result.h2h[i][j]; return i === j ? <td key={j} className="heat" style={{ background: 'var(--surface-2)' }}>–</td> :
                <td key={j} className="heat" style={{ background: `color-mix(in srgb, var(--seq-400) ${Math.max(0, (v - 0.35) * 260)}%, transparent)`, color: v > 0.62 ? '#fff' : 'inherit', fontWeight: r.isMe || c.isMe ? 650 : 400 }}>{pct(v, 0)}</td>; })}</tr>))}</tbody>
        </table></div>
      </div>
      <div className="card">
        <h2>Shared players (overlap)</h2>
        <div className="cap">Players who sit on both rosters make two teams move together: their results cancel out in a head-to-head and amplify when you need to pass a third team. Counts show shared players who are live this week (not out/IR); hover a cell for names.</div>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th></th>{teams.map((t) => <th key={t.name} className="num" style={{ textAlign: 'center', whiteSpace: 'normal', fontSize: 11 }}>{t.name}</th>)}</tr></thead>
          <tbody>{teams.map((r, i) => (
            <tr key={r.name}><td>{r.isMe ? <b>{r.name}</b> : r.name}</td>
              {teams.map((c, j) => { const o = overlap[i][j]; return o === null ? <td key={j} className="heat" style={{ background: 'var(--surface-2)' }}>–</td> :
                <td key={j} className="heat" title={o.live.join(', ') || 'no live shared players'} style={{ background: `color-mix(in srgb, var(--seq-400) ${o.live.length * 14}%, transparent)`, color: o.live.length >= 5 ? '#fff' : 'inherit' }}>{o.live.length}</td>; })}</tr>))}</tbody>
        </table></div>
      </div>
    </div>
  );
}
