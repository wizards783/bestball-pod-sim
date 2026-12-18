import React from 'react';
import { liveCount } from '../data/liveGame.js';

const EVERY = [1, 2, 3, 5, 10];
const STRENGTH = [[0, 'Off'], [0.5, 'Half'], [1, 'Normal'], [1.5, 'Strong']];
const clockText = (g) => (g.state === 'post' ? 'Final' : g.halftime ? 'Halftime' : g.detail || `Q${g.period} ${g.clock}`);
const signed = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);

// Inputs-tab card: in-game projections (clock + score + stats so far -> rest-of-game simulation).
export default function LiveCard({ cfg, setCfg, snap, msg, onRefresh }) {
  const games = (snap && snap.games) || [];
  const n = liveCount(snap);
  const when = snap ? new Date(snap.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : null;
  return (
    <div className="card">
      <h2>In-game projections</h2>
      <div className="cap">
        While games are being played the simulator only simulates what is left of each game, added to the fantasy points a player has already scored (from Sleeper's live stats).
        His remaining projection is his pre-game projection (your uploaded file if you have one, otherwise the built-in one) times the share of the game left, adjusted for <b>game script</b>:
        a team that is further ahead than the pre-game line expected runs more and throws less, a team that is behind does the opposite, and the effect grows as time runs out.
        The <b>spread</b> shrinks with the clock too (about the square root of the time left), so a player with one minute to go is almost at his final score.
        A player with a stat line is treated as active; a questionable player with no touches late in a game is treated as less likely to be playing.
        Not included: kick/punt-return touchdowns, in-game injuries, and weather or pace changes.
      </div>
      <div className="controls">
        <label><input type="checkbox" checked={cfg.on} onChange={(e) => setCfg({ ...cfg, on: e.target.checked })} /> Use in-game projections</label>
        <label title="How often to re-read the clock and stats while a game is in progress. Each update re-runs the simulations.">Update every <select value={cfg.every} onChange={(e) => setCfg({ ...cfg, every: +e.target.value })}>{EVERY.map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
        <label title="How much a lopsided score changes the remaining workload. Off = only the clock matters.">Game-script effect <select value={cfg.strength} onChange={(e) => setCfg({ ...cfg, strength: +e.target.value })}>{STRENGTH.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <button className="btn" onClick={onRefresh} disabled={!cfg.on}>Update now</button>
        {when && <span className="tiny">last read {when}{n ? ` · ${n} players mid-game` : ''}</span>}
        {msg && <span className="tiny">{msg}</span>}
      </div>
      {cfg.on && games.length > 0 && (
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Game</th><th>Status</th><th className="num">Score</th><th className="num">Left</th><th className="num" title="How far each team is ahead of (+) or behind (−) the pre-game line, squashed to −1…+1. Positive = leaning on the run.">Script (away / home)</th></tr></thead>
            <tbody>{games.map((g) => (
              <tr key={g.key}>
                <td><b>{g.away}</b> @ <b>{g.home}</b></td><td>{clockText(g)}</td>
                <td className="num">{g.awayScore}–{g.homeScore}</td>
                <td className="num">{g.state === 'post' ? '–' : `${Math.round(g.fRem * 100)}%`}</td>
                <td className="num">{g.state === 'post' ? '–' : `${g.away} ${signed(g.tiltAway)} / ${g.home} ${signed(g.tiltHome)}`}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {cfg.on && snap && games.length === 0 && <div className="tiny">No game is in progress right now. This card fills in at kickoff.</div>}
    </div>
  );
}
