import React, { useMemo, useState } from 'react';
import { FORMATS, U, getPlayer } from '../lab/labData.js';
import { num } from '../util.js';

const tm = (x, d = 2) => (x === null || x === undefined ? '–' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d));

// Portfolio-wide rooting guide: for each player, how many MORE of your teams advance (on average, across every pod
// at once) when he booms than when he busts. Teams of yours that share a player move together, so a player on many of
// your teams is a big swing, and a rival's star can be a big "root against". DraftKings and Underdog are simulated
// separately (different scoring), but the swing is additive, so "Both" is simply the sum of the two.
function formatRows(port, pods, gameByTeam) {
  const pf = port && port.result && port.result.portfolio;
  if (!pf || !pf.lev) return null;
  const exposure = new Map();
  let nMine = 0;
  (pods || []).forEach((pod) => pod.teams.forEach((t) => {
    if (t.mine) nMine++;
    const seen = new Set();
    t.players.forEach((id) => {
      if (seen.has(id)) return; seen.add(id);
      const e = exposure.get(id) || { mine: 0, rivals: 0 };
      if (t.mine) e.mine++; else e.rivals++;
      exposure.set(id, e);
    });
  }));
  const rows = new Map();
  pf.lev.forEach((e) => {
    const ex = exposure.get(e.id);
    if (!ex) return;   // only players who are actually rostered somewhere in this format's pods
    const [c0, c1, c2, c3] = e.cnt, [a0, a1, a2, a3] = e.adv;
    const playMass = c1 + c2 + c3;
    const pPlay = playMass > 0 && a1 !== null && a2 !== null && a3 !== null ? (c1 * a1 + c2 * a2 + c3 * a3) / playMass : null;
    const boomBust = a3 !== null && a1 !== null ? a3 - a1 : null;
    const p = getPlayer(e.id) || {};
    rows.set(e.id, {
      id: e.id, name: e.name, pos: e.pos, team: e.team, pOut: c0, ex, g: gameByTeam[e.team], home: p.home, opp: p.opp,
      eff: boomBust === null ? null : boomBust * (1 - c0),
      avail: a0 !== null && pPlay !== null && c0 > 0.02 ? pPlay - a0 : null, a0, pPlay,
    });
  });
  return { rows, nMine, exp: pf.exp, baseline: pf.baseline };
}

export default function PortfolioLeverage({ ports, status, podsByFmt, formatsPresent, goTo }) {
  const [view, setView] = useState('all');
  const [scope, setScope] = useState('all');
  const [limit, setLimit] = useState(12);
  const gameByTeam = useMemo(() => { const g = {}; U.games.forEach((x) => { g[x.away] = x; g[x.home] = x; }); return g; }, []);
  const per = useMemo(() => {
    const o = {};
    formatsPresent.forEach((f) => { o[f] = formatRows(ports[f], podsByFmt[f], gameByTeam); });
    return o;
  }, [ports, podsByFmt, formatsPresent, gameByTeam]);

  const shown = formatsPresent.filter((f) => view === 'all' || view === f || !formatsPresent.includes(view));
  const ready = shown.filter((f) => per[f]);
  const waiting = shown.filter((f) => !per[f]);
  const nMine = ready.reduce((s, f) => s + per[f].nMine, 0);
  const rows = useMemo(() => {
    const m = new Map();
    ready.forEach((f) => per[f].rows.forEach((r, id) => {
      const c = m.get(id);
      const part = { fmt: f, eff: r.eff, avail: r.avail };
      if (!c) { m.set(id, { ...r, ex: { ...r.ex }, parts: [part], n: 1, effT: r.eff, availT: r.avail, a0T: r.a0, pPlayT: r.pPlay }); return; }
      c.n++; c.pOut = (c.pOut * (c.n - 1) + r.pOut) / c.n;
      c.ex.mine += r.ex.mine; c.ex.rivals += r.ex.rivals; c.parts.push(part);
      c.effT = c.effT === null || r.eff === null ? (c.effT ?? r.eff) : c.effT + r.eff;
      c.availT = c.availT === null || r.avail === null ? (c.availT ?? r.avail) : c.availT + r.avail;
      c.a0T = c.a0T === null || r.a0 === null ? (c.a0T ?? r.a0) : c.a0T + r.a0;
      c.pPlayT = c.pPlayT === null || r.pPlay === null ? (c.pPlayT ?? r.pPlay) : c.pPlayT + r.pPlay;
    }));
    return [...m.values()].map((r) => ({ ...r, eff: r.effT, avail: r.availT, a0: r.a0T, pPlay: r.pPlayT }));
  }, [per, view, formatsPresent]);   // eslint-disable-line react-hooks/exhaustive-deps
  const exp = ready.reduce((s, f) => s + per[f].exp, 0), baseline = ready.reduce((s, f) => s + per[f].baseline, 0);

  if (!ready.length) {
    return <div className="card">{Object.values(status || {}).some((x) => x && x.running) ? 'Simulating your portfolio…' : <>Upload your pods CSV on the <a href="#" onClick={(e) => { e.preventDefault(); goTo('portfolio'); }}>Portfolio</a> tab to see portfolio-wide rooting interests.</>}</div>;
  }

  const live = rows.filter((r) => r.eff !== null && r.pOut < 0.95);   // players who are ruled out have nothing to root on
  const pass = (r) => (scope === 'mine' ? r.ex.mine > 0 : scope === 'rivals' ? r.ex.mine === 0 : true);
  const forList = live.filter(pass).filter((r) => r.eff > 0).sort((a, b) => b.eff - a.eff).slice(0, limit);
  const againstList = live.filter(pass).filter((r) => r.eff < 0).sort((a, b) => a.eff - b.eff).slice(0, limit);
  const maxAbs = Math.max(0.001, ...forList.map((r) => Math.abs(r.eff)), ...againstList.map((r) => Math.abs(r.eff)));
  const avail = rows.filter((r) => r.avail !== null && r.pOut > 0.03 && r.pOut < 0.97 && r.ex.mine > 0).sort((a, b) => Math.abs(b.avail) - Math.abs(a.avail)).slice(0, 12);

  // games ranked by how much of your portfolio rides on them (weighted by the chance the player is active)
  const games = (() => {
    const m = new Map();
    live.forEach((r) => {
      if (!r.g) return;
      const k = r.g.away + '@' + r.g.home;
      const v = (m.get(k) || { g: r.g, stake: 0, players: [] });
      const eff = r.eff;
      v.stake += Math.abs(eff); v.players.push({ ...r, eff });
      m.set(k, v);
    });
    return [...m.values()].map((v) => ({
      ...v,
      up: v.players.filter((p) => p.eff > 0).sort((a, b) => b.eff - a.eff).slice(0, 2),
      down: v.players.filter((p) => p.eff < 0).sort((a, b) => a.eff - b.eff).slice(0, 2),
    })).sort((a, b) => b.stake - a.stake).slice(0, 10);
  })();

  const renderList = ({ title, cap, list, sign }) => (
    <div className="card" key={title}>
      <h2>{title}</h2>
      <div className="cap">{cap}</div>
      <div className="swing">
        <div className="swrow head"><div className="swhead">Player</div><div className="swhead">{sign > 0 ? 'root for →' : '← root against'}</div><div className="swhead" style={{ textAlign: 'right' }}>Swing</div><div className="swhead" style={{ textAlign: 'right' }}>On yours</div></div>
        {list.map((r) => {
          const w = (Math.abs(r.eff) / maxAbs) * 50;
          return (
            <div className="swrow" key={r.id}>
              <div className="who">
                <div className="l1"><span className={'pill pos-' + r.pos}>{r.pos}</span>{r.name}</div>
                <div className="l2">{r.team} {r.g ? `${r.home ? 'vs' : '@'} ${r.opp} · ${r.g.day} ${r.g.time.replace(' ET', '')}` : ''}{r.pOut > 0.02 ? ` · ${Math.round(r.pOut * 100)}% out` : ''}{r.ex.rivals ? ` · ${r.ex.rivals} rival${r.ex.rivals === 1 ? '' : 's'}` : ''}{r.parts.length > 1 ? ` · ${r.parts.map((x) => `${x.fmt === 'dk' ? 'DK' : 'UD'} ${tm(x.eff)}`).join(' / ')}` : ''}</div>
              </div>
              <div className="dv" role="img" aria-label={`${r.name}: ${tm(r.eff)} of your teams advance when he booms instead of busts`}>
                <div className="mid" />
                {r.eff >= 0 ? <div className="b pos" style={{ left: '50%', width: `${w}%` }} /> : <div className="b neg" style={{ right: '50%', width: `${w}%` }} />}
              </div>
              <div className={'num ' + (r.eff >= 0 ? 'pos-t' : 'neg-t')} style={{ textAlign: 'right', fontWeight: 600 }}>{tm(r.eff)}</div>
              <div className="num muted" style={{ textAlign: 'right' }}>{r.ex.mine ? `${r.ex.mine} of ${nMine}` : '–'}</div>
            </div>
          );
        })}
        {list.length === 0 && <div className="muted" style={{ padding: '8px 0' }}>Nothing in this view.</div>}
      </div>
    </div>
  );

  return (
    <div className="grid">
      <div className="controls">
        {formatsPresent.length > 1 && <div className="seg" role="group" aria-label="Contest format">{[['all', 'Both sites'], ...formatsPresent.map((f) => [f, FORMATS[f].name])].map(([k, l]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>{l}</button>)}</div>}
        <div className="seg" role="group" aria-label="Scope">
          {[['all', 'Everyone'], ['mine', 'Players on my teams'], ['rivals', 'Rivals only']].map(([k, l]) => <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>)}
        </div>
        <label>Show <select value={limit} onChange={(e) => setLimit(+e.target.value)}>{[8, 12, 20, 40].map((n) => <option key={n}>{n}</option>)}</select> each</label>
      </div>

      {waiting.length > 0 && <div className="note">Still simulating {waiting.map((f) => FORMATS[f].name).join(' and ')}; the numbers below cover {ready.map((f) => FORMATS[f].name).join(' and ')} only.</div>}
      <div className="kpis">
        <div className="kpi"><div className="l">Your teams</div><div className="v">{nMine}</div><div className="d">{ready.map((f) => `${per[f].nMine} ${FORMATS[f].name}`).join(' + ')}, all pods at once</div></div>
        <div className="kpi"><div className="l">Expected to advance</div><div className="v">{num(exp, 2)}</div><div className="d">baseline {num(baseline, 2)}</div></div>
      </div>

      <div className="two-col">
        {renderList({ title: 'Root for', sign: 1, list: forList,
          cap: <>Swing = the expected number of <b>your teams that advance</b> when the player has a boom game (top third of his own outcomes) minus when he busts (bottom third), across every pod of the site(s) selected at once, scaled by his chance of playing (a player who is 75% likely to sit counts a quarter as much). A player on several of your teams counts for each of them, and a rival's player who drags down your opponents shows up here too.</> })}
        {renderList({ title: 'Root against', sign: -1, list: againstList,
          cap: <>Players whose big games cost your portfolio the most, nearly always because they sit on the rosters of the rivals you are chasing. "On yours" is how many of your teams have him. A player you own can still land here when he is on more rival rosters in your pods than on yours.</> })}
      </div>

      <div className="card">
        <h2>Games that matter most</h2>
        <div className="cap">Total swing from every player in the game, with each player's swing weighted by the chance he is active. The names are the players you most want to boom, and the ones you most want to bust, in that game.</div>
        <table className="tbl">
          <thead><tr><th>Game</th><th className="num">Total swing</th><th>Root for</th><th>Root against</th></tr></thead>
          <tbody>
            {games.map((v) => (
              <tr key={v.g.away + v.g.home}>
                <td style={{ whiteSpace: 'nowrap' }}><b>{v.g.away}</b> @ <b>{v.g.home}</b> <span className="tiny">{v.g.day} {v.g.time.replace(' ET', '')}</span></td>
                <td className="num"><b>{num(v.stake, 2)}</b></td>
                <td>{v.up.map((p) => `${p.name} (${tm(p.eff)})`).join(', ') || '–'}</td>
                <td>{v.down.map((p) => `${p.name} (${tm(p.eff)})`).join(', ') || '–'}</td>
              </tr>
            ))}
            {games.length === 0 && <tr><td colSpan="4" className="muted">No games with players that move your portfolio.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Availability swings</h2>
        <div className="cap">Players on your teams whose inactive/active status moves your portfolio the most, in expected teams advancing. Every player is 100% or 0% to play by default, so this is empty unless you set a Plays % between 0 and 100 on the Inputs tab.</div>
        <table className="tbl">
          <thead><tr><th>Player</th><th className="num">On yours</th><th className="num">Plays</th><th className="num">Teams if sits</th><th className="num">Teams if plays</th><th className="num">Swing</th></tr></thead>
          <tbody>
            {avail.map((r) => (
              <tr key={r.id}>
                <td><span className={'pill pos-' + r.pos}>{r.pos}</span> <b>{r.name}</b> <span className="tiny">{r.team}</span></td>
                <td className="num">{r.ex.mine} of {nMine}</td>
                <td className="num">{Math.round((1 - r.pOut) * 100)}%</td>
                <td className="num">{num(r.a0, 2)}</td><td className="num">{num(r.pPlay, 2)}</td>
                <td className={'num ' + (r.avail >= 0 ? 'pos' : 'neg')}><b>{tm(r.avail)}</b></td>
              </tr>
            ))}
            {avail.length === 0 && <tr><td colSpan="6" className="muted">No one on your teams has a Plays % between 0 and 100.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
