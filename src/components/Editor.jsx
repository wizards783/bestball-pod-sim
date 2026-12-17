import React, { useMemo, useState } from 'react';
import { DEFAULT_SETTINGS } from '../util.js';
import { GAMES } from '../lab/labData.js';

export default function Editor({ players, settings, setSettings, liveFinal = {} }) {
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('uncertain');
  const gameByTeam = useMemo(() => { const m = {}; GAMES.forEach((g) => { m[g.away] = g; m[g.home] = g; }); return m; }, []);
  const owned = (p) => p.exposure.dk + p.exposure.ud;
  const edited = (p) => settings.pPlay[p.id] !== undefined || settings.actual[p.id] !== undefined || settings.mean[p.id] !== undefined;
  const list = players.filter((p) => {
    if (q && !p.name.toLowerCase().includes(q.toLowerCase()) && !p.team.toLowerCase().includes(q.toLowerCase())) return false;
    if (scope === 'mine') return owned(p) > 0;
    if (scope === 'uncertain') return (owned(p) > 0 && p.pDefault > 0 && p.pDefault < 1) || edited(p);
    return true;
  }).sort((a, b) => (owned(b) > 0) - (owned(a) > 0) || owned(b) - owned(a) || a.team.localeCompare(b.team) || a.name.localeCompare(b.name));

  const upd = (key, id, val, dflt) => setSettings((s) => {
    const cur = { ...s[key] };
    if (val === null || val === '' || Number.isNaN(val) || val === dflt) delete cur[id]; else cur[id] = val;
    return { ...s, [key]: cur };
  });
  const setParam = (k, v) => setSettings((s) => ({ ...s, params: { ...s.params, [k]: v } }));
  const bulk = (fn) => setSettings((s) => { const pPlay = { ...s.pPlay }; players.forEach((p) => { if (owned(p) > 0 && p.pDefault > 0 && p.pDefault < 1) { const v = fn(p); if (v === p.pDefault) delete pPlay[p.id]; else pPlay[p.id] = v; } }); return { ...s, pPlay }; });
  const nOv = Object.keys(settings.pPlay).length + Object.keys(settings.mean).length + Object.keys(settings.actual).length;

  return (
    <div className="grid">
      <div className="card">
        <h2>Simulation settings</h2>
        <div className="cap">Everything here re-runs the simulation automatically. Changes are saved in your browser.</div>
        <div className="controls">
          <label title="Used for the single-pod tabs (the Pod overview tab and its subtabs)">Pod simulations <select value={settings.params.n} onChange={(e) => setParam('n', +e.target.value)}>{[20000, 60000, 150000, 400000].map((n) => <option key={n} value={n}>{n.toLocaleString()}</option>)}</select></label>
          <label title="Used for the Portfolio page, which simulates every pod at once">Portfolio simulations <select value={settings.params.portN} onChange={(e) => setParam('portN', +e.target.value)}>{[10000, 20000, 50000, 100000].map((n) => <option key={n} value={n}>{n.toLocaleString()}</option>)}</select></label>
          <label title="0 = every player independent; 1 = calibrated stacks and shootouts; 2 = double the correlation">Correlation <input type="range" min="0" max="2" step="0.1" value={settings.params.corrScale} onChange={(e) => setParam('corrScale', +e.target.value)} /> <b className="num">{settings.params.corrScale.toFixed(1)}×</b></label>
          <label title="Scales every player's outcome spread">Volatility <input type="range" min="0.6" max="1.4" step="0.05" value={settings.params.volScale} onChange={(e) => setParam('volScale', +e.target.value)} /> <b className="num">{settings.params.volScale.toFixed(2)}×</b></label>
        </div>
        <div className="controls">
          <button className="btn" onClick={() => bulk(() => 1)}>All questionable players play</button>
          <button className="btn" onClick={() => bulk(() => 0)}>All questionable players sit</button>
          <button className="btn" onClick={() => setSettings({ ...DEFAULT_SETTINGS, params: { ...DEFAULT_SETTINGS.params, n: settings.params.n, portN: settings.params.portN } })}>Reset everything{nOv ? ` (${nOv} edits)` : ''}</button>
        </div>
      </div>
      <div className="card">
        <h2>Player inputs</h2>
        <div className="cap"><b>Plays %</b>: chance he's active. <b>Proj</b>: mean DraftKings points if he plays (default blends RotoWire + PropSims; for Underdog it is scaled to half-PPR / no bonus automatically). <b>Actual</b>: a final score the simulation treats as already played - the rest conditions on it (including correlated teammates/opponents in the same game). Final scores are locked automatically for both DraftKings and Underdog once a game ends (shown greyed as "NN.N final"). Type a DraftKings-points score here to override one, or 0 for a player who didn't play; typed scores apply to DraftKings pods only.</div>
        <div className="controls">
          <input type="search" placeholder="Search player or team…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="seg" role="group">{[['uncertain', 'Uncertain & edited'], ['mine', 'On my teams'], ['all', 'All players']].map(([k, l]) => <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>)}</div>
          <span className="tiny">{list.length} players</span>
        </div>
        <div className="tbl-wrap" style={{ maxHeight: 640, overflowY: 'auto' }}>
          <table className="tbl">
            <thead><tr><th>Player</th><th>Game</th><th>On my teams</th><th className="num">Plays %</th><th className="num">Proj</th><th className="num">Actual</th><th>Note</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const pv = settings.pPlay[p.id] !== undefined ? settings.pPlay[p.id] : p.pDefault;
                const g = gameByTeam[p.team];
                return (
                  <tr key={p.id} className={pv === 0 ? 'out' : ''}>
                    <td className="nm"><span className={'pill pos-' + p.pos}>{p.pos}</span> <b>{p.name}</b> <span className="tiny">{p.team || 'no team'}</span></td>
                    <td className="tiny" style={{ whiteSpace: 'nowrap' }}>{g ? `${g.day} ${g.time.replace(' ET', '')}` : '–'}</td>
                    <td className="tiny" style={{ whiteSpace: 'nowrap' }}>{p.exposure.dk ? `DK ${p.exposure.dk}` : ''}{p.exposure.dk && p.exposure.ud ? ' · ' : ''}{p.exposure.ud ? `UD ${p.exposure.ud}` : ''}</td>
                    <td className="num"><input type="number" min="0" max="100" step="5" value={Math.round(pv * 100)} onChange={(e) => upd('pPlay', p.id, e.target.value === '' ? null : Math.max(0, Math.min(100, +e.target.value)) / 100, p.pDefault)} style={settings.pPlay[p.id] !== undefined ? { borderColor: 'var(--accent)' } : null} /></td>
                    <td className="num">{!p.custom ? <input type="number" step="0.5" min="0" placeholder={p.mean.toFixed(1)} value={settings.mean[p.id] ?? ''} onChange={(e) => upd('mean', p.id, e.target.value === '' ? null : +e.target.value)} style={settings.mean[p.id] !== undefined ? { borderColor: 'var(--accent)' } : null} /> : <span className="tiny">–</span>}</td>
                    <td className="num">{!p.custom ? <input type="number" step="0.1" min="0" placeholder={liveFinal[p.id] !== undefined ? `${liveFinal[p.id]} final` : '–'} title={liveFinal[p.id] !== undefined ? 'Locked automatically from the final box score. Type a number to override (DraftKings points).' : undefined} value={settings.actual[p.id] ?? ''} onChange={(e) => upd('actual', p.id, e.target.value === '' ? null : +e.target.value)} style={settings.actual[p.id] !== undefined ? { borderColor: 'var(--accent)' } : null} /> : null}</td>
                    <td className="tiny" style={{ maxWidth: 340 }}>{p.pNote}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
