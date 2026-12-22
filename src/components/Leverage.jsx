import React, { useMemo, useState } from 'react';
import { slotOfGame, pp, pct, num, colorVar, poss, Poss } from '../util.js';
import { Owners } from './charts.jsx';
import { swings } from './lev.js';

export default function Leverage({ data, result, slots }) {
  const meIdx = result.teams.findIndex((t) => t.isMe);
  const [ti, setTi] = useState(meIdx);
  const [scope, setScope] = useState('all');
  const [limit, setLimit] = useState(20);
  const team = result.teams[ti];
  const byId = useMemo(() => new Map(data.players.map((p) => [p.id, p])), [data]);
  const gameByTeam = useMemo(() => { const m = {}; data.games.forEach((g) => { m[g.away] = g; m[g.home] = g; }); return m; }, [data]);
  const sw = useMemo(() => swings(result.leverage[ti], byId), [result, ti, byId]);
  const all = sw.filter((s) => s.boomBust !== null);
  const filt = all.filter((s) => (scope === 'mine' ? s.owners.includes(team.name) : scope === 'rivals' ? !s.owners.includes(team.name) : true))
    .sort((a, b) => Math.abs(b.boomBust) - Math.abs(a.boomBust)).slice(0, limit);
  const maxAbs = Math.max(0.01, ...filt.map((s) => Math.abs(s.boomBust)));
  const avail = sw.filter((s) => s.avail !== null && s.pOut > 0.03 && s.pOut < 0.97).sort((a, b) => Math.abs(b.avail) - Math.abs(a.avail)).slice(0, 12);

  return (
    <div className="grid">
      <div className="controls">
        <label>Rooting guide for: <select value={ti} onChange={(e) => setTi(+e.target.value)}>{result.teams.map((t, i) => <option key={t.name} value={i}>{t.name}{t.isMe ? ' (you)' : ''}</option>)}</select></label>
        <div className="seg" role="group" aria-label="Scope">
          {[['all', 'Everyone'], ['mine', 'Own players'], ['rivals', 'Rivals only']].map(([k, l]) => <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>)}
        </div>
        <label>Show <select value={limit} onChange={(e) => setLimit(+e.target.value)}>{[10, 20, 40].map((n) => <option key={n}>{n}</option>)}</select></label>
      </div>

      <div className="card">
        <h2>Who swings {poss(team)} odds most</h2>
        <div className="cap">For each player: {poss(team)} chance to advance when he has a <b>boom</b> game (top third of his own outcomes) minus when he <b>busts</b> (bottom third). Blue bars = you want him to boom. Red = you want him to bust (a rival's player). Values in percentage points of advance probability. Base: {pct(team.pAdv)}.</div>
        <div className="swing">
          <div className="swrow head"><div className="swhead">Player</div><div className="swhead">← root against · root for →</div><div className="swhead" style={{ textAlign: 'right' }}>Boom−bust</div><div className="swhead" style={{ textAlign: 'right' }}>Sits−plays</div></div>
          {filt.map((s) => {
            const g = gameByTeam[s.p.team];
            const own = s.owners.includes(team.name);
            const w = (Math.abs(s.boomBust) / maxAbs) * 50;
            return (
              <div className="swrow" key={s.id}>
                <div className="who">
                  <div className="l1"><span className={'pill pos-' + s.pos}>{s.pos}</span>{s.name}<Owners names={s.owners} slots={slots} /></div>
                  <div className="l2">{s.p.team} {g ? `${s.p.home ? 'vs' : '@'} ${s.p.opp} · ${g.day} ${g.time.replace(' ET', '')}` : ''}{own ? ' · yours' : ''}{s.pOut > 0.02 ? ` · ${Math.round(s.pOut * 100)}% out` : ''}</div>
                </div>
                <div className="dv" role="img" aria-label={`${s.name}: ${s.boomBust >= 0 ? 'root for' : 'root against'} ${pp(s.boomBust)} points`}>
                  <div className="mid" />
                  {s.boomBust >= 0 ? <div className="b pos" style={{ left: '50%', width: `${w}%` }} /> : <div className="b neg" style={{ right: '50%', width: `${w}%` }} />}
                </div>
                <div className={'num ' + (s.boomBust >= 0 ? 'pos-t' : 'neg-t')} style={{ textAlign: 'right', fontWeight: 600 }}>{pp(s.boomBust)}</div>
                <div className="num muted" style={{ textAlign: 'right' }}>{s.avail === null ? '' : pp(-s.avail)}</div>
              </div>
            );
          })}
        </div>
        <div className="tiny" style={{ marginTop: 8 }}>"Sits−plays" = change in {poss(team)} advance odds if the player is inactive vs. active (only for players with real availability doubt).</div>
      </div>

      <div className="card">
        <h2>Availability swings</h2>
        <div className="cap">Players whose inactive/active status moves {poss(team)} advance odds the most. Every player is 100% or 0% to play by default, so this is empty unless you set a Plays % between 0 and 100 on the Inputs tab (for a what-if on a player who is questionable or whose status is about to change).</div>
        <table className="tbl">
          <thead><tr><th>Player</th><th>Owners</th><th className="num">Plays</th><th className="num">Advance if sits</th><th className="num">Advance if plays</th><th className="num">Swing</th></tr></thead>
          <tbody>
            {avail.map((s) => (
              <tr key={s.id}><td><span className={'pill pos-' + s.pos}>{s.pos}</span> <b>{s.name}</b> <span className="tiny">{s.p.team}</span></td><td><Owners names={s.owners} slots={slots} /></td>
                <td className="num">{pct(1 - s.pOut, 0)}</td><td className="num">{pct(s.p2[0])}</td><td className="num">{pct(s.p2[0] + s.avail)}</td>
                <td className={'num ' + (s.avail >= 0 ? 'pos' : 'neg')}><b>{pp(s.avail)}</b></td></tr>
            ))}
            {avail.length === 0 && <tr><td colSpan="6" className="muted">No players with a Plays % between 0 and 100 (set one on the Inputs tab for a what-if).</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
