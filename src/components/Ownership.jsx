import React, { useMemo, useState } from 'react';
import { colorVar } from '../util.js';

const POSITIONS = ['QB', 'RB', 'WR', 'TE'];
const YOURS = [['all', 'All'], ['mine', 'You own'], ['not', 'You don\'t own']];

// Who owns whom inside one contest. Filter by position (pick any combination) and search by player, NFL team or owner.
export default function Ownership({ data, slots }) {
  const teams = data.teams;
  const n = teams.length;
  const me = teams.find((t) => t.isMe);
  const meName = me && me.name;
  const [pos, setPos] = useState(() => new Set());           // empty = every position
  const [q, setQ] = useState('');
  const [yours, setYours] = useState('all');
  const [sort, setSort] = useState({ key: 'own', dir: -1 });

  const rows = useMemo(() => data.players.map((p) => {
    const owners = p.ownedBy || [];
    return { p, owners, cnt: owners.length, pct: owners.length / n, mine: !!meName && owners.includes(meName) };
  }), [data, n, meName]);

  const togglePos = (k) => setPos((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; });

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const val = (r) => ({ own: r.cnt, name: r.p.name, pos: POSITIONS.indexOf(r.p.pos), team: r.p.team || '', proj: r.p.mean, plays: r.p.p }[sort.key]);
    return rows
      .filter((r) => (pos.size === 0 || pos.has(r.p.pos))
        && (yours === 'all' || (yours === 'mine') === r.mine)
        && (!needle || r.p.name.toLowerCase().includes(needle) || (r.p.team || '').toLowerCase().includes(needle) || r.owners.some((o) => o.toLowerCase().includes(needle))))
      .sort((a, b) => { const x = val(a), y = val(b); const c = x < y ? -1 : x > y ? 1 : 0; return (c * sort.dir) || (b.cnt - a.cnt) || a.p.name.localeCompare(b.p.name); });
  }, [rows, pos, q, yours, sort]);

  const th = (key, label, cls = '') => (
    <th className={'sortable ' + cls} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (key === 'name' || key === 'team' || key === 'pos' ? 1 : -1) }))}
      aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );

  // roster counts by position, for the filter buttons
  const posCount = useMemo(() => { const m = {}; rows.forEach((r) => { m[r.p.pos] = (m[r.p.pos] || 0) + 1; }); return m; }, [rows]);
  const sharedWithMe = rows.filter((r) => r.mine && r.cnt > 1).length;
  const mineCount = rows.filter((r) => r.mine).length;

  return (
    <div className="card">
      <h2>Ownership in this contest</h2>
      <div className="cap">
        How many of the {n} teams roster each player{meName ? `, and who. You own ${mineCount} players here; ${sharedWithMe} of them are also on at least one other team.` : '.'} Pick several positions at once, or none to show every position.
        Search matches the player, his NFL team or an owner's name.
      </div>
      <div className="controls">
        <input type="search" placeholder="Search player, NFL team or owner…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search ownership" style={{ minWidth: 260 }} />
        <div className="seg" role="group" aria-label="Positions (select any number)">
          <button aria-pressed={pos.size === 0} onClick={() => setPos(new Set())}>All</button>
          {POSITIONS.map((k) => <button key={k} aria-pressed={pos.has(k)} onClick={() => togglePos(k)}>{k} <span className="tiny" style={{ color: 'inherit', opacity: 0.75 }}>{posCount[k] || 0}</span></button>)}
        </div>
        {meName && <div className="seg" role="group" aria-label="Your ownership">{YOURS.map(([k, l]) => <button key={k} aria-pressed={yours === k} onClick={() => setYours(k)}>{l}</button>)}</div>}
        <span className="tiny">{shown.length} of {rows.length} players</span>
      </div>
      <div className="tbl-wrap" style={{ maxHeight: 680, overflowY: 'auto' }}>
        <table className="tbl">
          <thead><tr>
            {th('pos', 'Pos')}{th('name', 'Player')}{th('team', 'Team')}
            {th('own', 'Owned by', 'num')}
            <th>Owners</th>
            {th('plays', 'Plays', 'num')}{th('proj', 'Proj', 'num')}
          </tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={7} className="tiny">No players match.</td></tr>}
            {shown.map(({ p, owners, cnt, pct, mine }) => (
              <tr key={p.id} className={p.p === 0 ? 'out' : ''}>
                <td><span className={'pill pos-' + p.pos}>{p.pos}</span></td>
                <td className="nm"><b>{p.name}</b>{mine && <span className="pill" style={{ marginLeft: 6 }}>yours</span>}</td>
                <td className="tiny">{p.team || '–'}</td>
                <td className="num" style={{ whiteSpace: 'nowrap' }}><b>{cnt}</b> <span className="tiny">of {n} · {Math.round(pct * 100)}%</span></td>
                <td style={{ minWidth: 220 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}>
                    {(owners.length > 15 ? [...owners].sort((a, b) => (b === meName) - (a === meName)).slice(0, 12) : owners).map((o) => (
                      <span key={o} className="tiny" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: o === meName ? 600 : 400, color: o === meName ? 'var(--text-primary)' : undefined }}>
                        <span className="dot" style={{ background: colorVar(slots[o]), width: 8, height: 8 }} />{o}{o === meName ? ' (you)' : ''}
                      </span>
                    ))}
                    {owners.length > 15 && <span className="tiny" title={owners.join(', ')}>+{owners.length - 12} more</span>}
                  </div>
                </td>
                <td className="num">{Math.round(p.p * 100)}%</td>
                <td className="num">{p.mean.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
