import React, { useRef } from 'react';
import { U } from '../lab/labData.js';

// Upload card for your own projections CSV (Inputs tab). The file is read in this browser and saved in its
// local storage; it is never sent anywhere and never becomes part of the site.
export default function ProjImport({ imp, error, busy, onFile, onClear }) {
  const input = useRef(null);
  const c = imp && imp.counts;
  const stale = !!imp && imp.week !== U.meta.week;   // loaded for an earlier week: kept on screen, not applied
  return (
    <div className="card">
      <h2>Your projections (CSV)</h2>
      <div className="cap">
        Use your own numbers instead of the built-in (Sleeper) projections. The <b>DK Proj</b> column drives DraftKings contests and the <b>Half PPR Proj</b> column drives Underdog contests; players are found by <b>Player</b> (with <b>Team</b> and <b>Pos</b> to break ties). If the file has <b>DK Ceiling</b> and <b>FD Ceiling</b> columns (the average of a player’s top 25% of outcomes) they set how big each player’s good games are: DK Ceiling for DraftKings, and FD Ceiling for Underdog after backing out FanDuel’s 300/100/100-yard bonuses (sized from each player’s FD Proj minus Half PPR Proj).
        Every player who has a projection is treated as <b>100% to play</b>; K and DST rows and and anyone the file doesn't list, or lists with a blank or 0 projection, is treated as <b>out (0%)</b>.
        Values you type in the table below still take priority. The file stays in this browser (it isn't uploaded anywhere or added to the site).
      </div>
      <div className="controls">
        <input ref={input} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f) onFile(f); e.target.value = ''; }} />
        <button className="btn" disabled={busy} onClick={() => input.current && input.current.click()}>{imp ? 'Replace CSV…' : 'Upload projections CSV…'}</button>
        {imp && <button className="btn" onClick={onClear}>Clear</button>}
        {busy && <span className="tiny">reading…</span>}
      </div>
      {error && <div className="note">{error}</div>}
      {imp && (
        <div style={{ marginTop: 8, lineHeight: 1.6 }}>
          <div><span className="pill flag">{stale ? 'not in use' : 'in use'}</span> <b>{imp.fileName || 'projections.csv'}</b> · loaded {new Date(imp.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
          {stale && <div className="note">This file was loaded for an earlier week{imp.week ? ` (Week ${imp.week})` : ''}, so it is being ignored: the simulator is on Week {U.meta.week} and every player is using the built-in projections. Upload this week's file to use your own numbers again.</div>}
          {!stale && <div><b>{c.players}</b> players now use your projections and are set to 100% to play
            ({imp.columns.dk ? <>DraftKings from “{imp.columns.dk}”: {c.dk}</> : 'no DraftKings column'}; {imp.columns.ud ? <>Underdog from “{imp.columns.ud}”: {c.ud}</> : 'no Underdog column'}).</div>}
          {!stale && <div>{c.dkCeil || c.fdCeil ? <>Upside shaped by ceilings: <b>{c.dkCeil}</b> DK, <b>{c.fdCeil}</b> FD (Underdog).</> : 'No ceiling columns found, so upside uses a generic by-position curve at each projected level.'}</div>}
          <div className="tiny">{c.rows} QB/RB/WR/TE rows · {c.noProj} with a blank or 0 projection (treated as out) · {c.other} K/DST rows skipped</div>
          {c.unmatched > 0 && (
            <details style={{ marginTop: 4 }}>
              <summary><b>{c.unmatched}</b> players weren’t found and were skipped</summary>
              <div className="tiny" style={{ marginTop: 4 }}>{imp.unmatched.map((u) => `${u.name} (${u.pos || '?'}, ${u.team || '?'})`).join('; ')}{c.unmatched > imp.unmatched.length ? '; …' : ''}</div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
