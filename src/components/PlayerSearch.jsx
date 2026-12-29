import React, { useMemo, useState } from 'react';
import { FORMATS, getPlayer, norm } from '../lab/labData.js';
import { money, moneyD } from '../util.js';

// Find every team (yours, or everyone's in your pods) that holds one or more players, with its contest and live expected payout.
// Click a row to open that contest. EVs come from the portfolio simulation, so they refresh with the in-game projections.
export default function PlayerSearch({ pods, evMap, status, live, selectTeam, goTo, state, setState }) {
  // the search lives in App, so it survives opening a pod and coming back
  const { picked, mode, scope, fmtF, sort } = state;
  const setPicked = (f) => setState((s) => ({ ...s, picked: typeof f === 'function' ? f(s.picked) : f }));
  const setMode = (v) => setState((s) => ({ ...s, mode: v }));
  const setScope = (v) => setState((s) => ({ ...s, scope: v }));
  const setFmtF = (v) => setState((s) => ({ ...s, fmtF: v }));
  const setSort = (f) => setState((s) => ({ ...s, sort: typeof f === 'function' ? f(s.sort) : f }));
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);

  // every player on any roster in the uploaded pods, with how many teams hold him
  const roster = useMemo(() => {
    const m = new Map();
    pods.forEach((p) => p.teams.forEach((t) => t.players.forEach((id) => {
      const e = m.get(id) || { id, mine: 0, all: 0 };
      e.all++; if (t.mine) e.mine++;
      m.set(id, e);
    })));
    return [...m.values()].map((e) => { const p = getPlayer(e.id) || {}; return { ...e, name: p.name || e.id, pos: p.pos || '', team: p.team || '', key: norm(p.name || e.id) }; });
  }, [pods]);

  const matches = useMemo(() => {
    const t = norm(q).split(' ').filter(Boolean);
    if (!t.length) return [];
    return roster.filter((r) => !picked.includes(r.id) && t.every((w) => r.key.includes(w) || r.team.toLowerCase().startsWith(w)))
      .sort((a, b) => (b.mine - a.mine) || (b.all - a.all) || a.name.localeCompare(b.name)).slice(0, 8);
  }, [q, roster, picked]);

  const add = (id) => { setPicked((p) => [...p, id]); setQ(''); setOpen(false); setHi(0); };
  const remove = (id) => setPicked((p) => p.filter((x) => x !== id));

  const formatsPresent = useMemo(() => ['dk', 'ud'].filter((f) => pods.some((p) => p.format === f)), [pods]);
  const rows = useMemo(() => {
    if (!picked.length) return [];
    const out = [];
    pods.forEach((pod) => {
      if (fmtF !== 'all' && pod.format !== fmtF) return;
      const mineN = pod.teams.filter((t) => t.mine).length;
      let mi = 0;
      pod.teams.forEach((t) => {
        if (t.mine) mi++;
        if (scope === 'mine' && !t.mine) return;
        const has = picked.filter((id) => t.players.includes(id));
        if (mode === 'all' ? has.length !== picked.length : !has.length) return;
        const v = evMap.get(pod.key + '|' + t.id);
        out.push({ pod, team: t, has, ev: v ? v.ev : null, med: v ? v.med : null, base: v ? v.base : 0, label: t.mine ? `You${mineN > 1 ? ` (team ${mi} of ${mineN})` : ''}` : t.user });
      });
    });
    const val = (r) => (sort.key === 'ev' || sort.key === 'med' ? (r[sort.key] === null ? -1 : r[sort.key]) : sort.key === 'contest' ? r.pod.contestShort : sort.key === 'edge' ? (r.ev === null ? -1e12 : r.ev - r.base) : r.label);
    return out.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir || a.pod.contestShort.localeCompare(b.pod.contestShort); });
  }, [picked, pods, evMap, scope, mode, fmtF, sort]);

  const th = (key, label, cls = '') => (
    <th className={'sortable ' + cls} onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : (['ev', 'med', 'edge'].includes(key) ? -1 : 1) }))}
      aria-sort={sort.key === key ? (sort.dir < 0 ? 'descending' : 'ascending') : 'none'}>{label}{sort.key === key ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>
  );
  const known = rows.filter((r) => r.ev !== null);
  const evSum = known.reduce((s, r) => s + r.ev, 0);
  const open_ = (r) => {
    // a rival's row opens the contest through your own team in it
    const mineT = r.team.mine ? r.team : r.pod.teams.find((t) => t.mine);
    if (mineT) { selectTeam(r.pod.key, mineT.id); goTo('overview'); }
  };
  const running = Object.values(status || {}).some((s) => s && s.running);

  return (
    <div className="grid">
      <div className="card">
        <h2>Find teams by player</h2>
        <div className="cap">
          Add one or more players to see every team that holds them, with its contest and <b>expected payout</b>. The numbers come from the portfolio simulation, so while games are in progress they update with the in-game projections.
          Click a row to open that contest.
        </div>
        <div className="controls" style={{ alignItems: 'flex-start' }}>
          <div className="combo" style={{ minWidth: 280, flex: '0 1 340px' }}>
            <input type="search" placeholder="Add a player (name or team)…" value={q} autoComplete="off" style={{ width: '100%' }}
              onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                else if (e.key === 'Enter' && matches[hi]) { e.preventDefault(); add(matches[hi].id); }
                else if (e.key === 'Escape') setOpen(false);
                else if (e.key === 'Backspace' && !q && picked.length) remove(picked[picked.length - 1]);
              }} />
            {open && q.trim() && (
              <div className="dropdown" role="listbox">
                {matches.length === 0 && <div className="opt muted">No player on your rosters matches “{q}”.</div>}
                {matches.map((m, i) => (
                  <div key={m.id} role="option" aria-selected={i === hi} className={'opt' + (i === hi ? ' hi' : '')} onMouseDown={(e) => { e.preventDefault(); add(m.id); }} onMouseEnter={() => setHi(i)}>
                    <span><span className={'pill pos-' + m.pos}>{m.pos}</span> <b>{m.name}</b> <span className="tiny">{m.team}</span></span>
                    <span className="tiny">{m.mine} yours · {m.all} total</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="seg" role="group" aria-label="Match mode" title="Teams that hold every player you added, or any one of them">{[['all', 'Has all'], ['any', 'Has any']].map(([k, l]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div>
          <div className="seg" role="group" aria-label="Teams to search" title="Only your teams, or every team in your contests (rivals included)">{[['mine', 'My teams'], ['everyone', 'Everyone in my contests']].map(([k, l]) => <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>)}</div>
          {formatsPresent.length > 1 && <div className="seg" role="group" aria-label="Format">{[['all', 'Both sites'], ...formatsPresent.map((f) => [f, FORMATS[f].name])].map(([k, l]) => <button key={k} aria-pressed={fmtF === k} onClick={() => setFmtF(k)}>{l}</button>)}</div>}
        </div>
        {picked.length > 0 && (
          <div className="chipbox" style={{ marginTop: 8 }}>
            {picked.map((id) => { const p = getPlayer(id) || { name: id }; return <span className="pchip" key={id}><span className={'pill pos-' + p.pos}>{p.pos}</span> {p.name} <span className="tiny">{p.team}</span><button type="button" aria-label={`Remove ${p.name}`} onClick={() => remove(id)}>×</button></span>; })}
            <button type="button" className="linkbtn" onClick={() => setPicked([])}>clear all</button>
          </div>
        )}
      </div>

      {picked.length > 0 && (
        <div className="card">
          <h2>{rows.length} team{rows.length === 1 ? '' : 's'}{picked.length > 1 ? (mode === 'all' ? ' with all of these players' : ' with any of these players') : ' with this player'}</h2>
          {rows.length > 0 && (
            <div className="chips">
              <span className="chip">Combined EV: <b>{money(evSum)}</b> from {known.length} team{known.length === 1 ? '' : 's'}{known.length < rows.length ? ` (${rows.length - known.length} still simulating)` : ''}</span>
              <span className="chip">Equal share: <b>{money(rows.reduce((s, r) => s + r.base, 0))}</b></span>
              {live && <span className="chip"><span className="pill flag">LIVE</span> EVs update with each in-game refresh</span>}
              {running && <span className="chip">re-simulating…</span>}
            </div>
          )}
          {rows.length === 0 ? (
            <div className="tiny" style={{ marginTop: 8 }}>No {scope === 'mine' ? 'team of yours' : 'team in your contests'} holds {picked.length > 1 && mode === 'all' ? 'all of those players together' : 'that player'}.{picked.length > 1 && mode === 'all' ? ' Try “Has any”.' : ''}</div>
          ) : (
            <div className="tbl-wrap" style={{ maxHeight: 640, overflowY: 'auto' }}>
              <table className="tbl">
                <thead><tr>{th('label', 'Team')}<th>Site</th>{th('contest', 'Contest')}<th className="num">Field</th>{th('ev', 'EV', 'num')}{th('med', 'Median', 'num')}{th('edge', 'vs. equal share', 'num')}{picked.length > 1 && <th>Has</th>}</tr></thead>
                <tbody>{rows.slice(0, 300).map((r) => (
                  <tr key={r.pod.key + r.team.id} className="clickable" onClick={() => open_(r)} title="Open this contest">
                    <td><b>{r.label}</b>{!r.team.mine && <span className="tiny"> (rival)</span>}</td>
                    <td><span className="pill fmt">{FORMATS[r.pod.format].short}</span></td>
                    <td>{r.pod.contestShort}</td>
                    <td className="num tiny">{r.pod.size}</td>
                    <td className="num"><b>{r.ev === null ? '…' : money(r.ev)}</b></td><td className="num">{r.med === null ? '' : money(r.med)}</td>
                    <td className="num" style={r.ev === null ? null : { color: r.ev >= r.base ? 'var(--pos-ink)' : 'var(--neg-ink)' }}>{r.ev === null ? '' : moneyD(r.ev - r.base)}</td>
                    {picked.length > 1 && <td className="tiny">{r.has.map((id) => (getPlayer(id) || { name: id }).name.split(' ').slice(-1)[0]).join(', ')}</td>}
                  </tr>))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {picked.length === 0 && <div className="card"><div className="tiny">Pick a player above to see which of your teams hold him. Add a second player to find teams with both (stacks), or switch to “Has any”.</div></div>}
    </div>
  );
}
