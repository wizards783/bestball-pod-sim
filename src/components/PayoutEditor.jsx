import React, { useState } from 'react';
import { FORMATS } from '../lab/labData.js';
import { parsePayouts, formatPayouts } from '../lab/payouts.js';
import { money } from '../util.js';

// What each contest pays, by finishing place. It comes from the CSV; a contest whose file has none can be filled in by hand.
export default function PayoutEditor({ pods, setPayouts }) {
  const [edit, setEdit] = useState(null);   // { key, text }
  const list = [...new Map(pods.map((p) => [p.payKey, p])).values()];
  const missing = list.filter((p) => !p.payouts.length);
  if (!list.length) return null;
  const parsed = edit ? parsePayouts(edit.text) : null;
  return (
    <div className="card">
      <h2>Payouts by contest</h2>
      <div className="cap">What each finishing place pays, read from your CSV. EV is built from these, so a contest with none counts as $0 until you enter them: place=dollars, separated by semicolons, for example <code>1=5000; 2=2500; 3-10=500</code>.</div>
      {missing.length > 0 && <div className="note">{missing.length === 1 ? `${missing[0].contestShort} has` : `${missing.length} contests have`} no payouts yet, so {missing.length === 1 ? 'it counts' : 'they count'} as $0.</div>}
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Contest</th><th className="num">Teams</th><th className="num">1st</th><th className="num">Places paid</th><th className="num">Total</th><th>Payouts</th><th /></tr></thead>
        <tbody>{list.map((p) => {
          const paid = p.payouts.filter((v) => v > 0).length, open = edit && edit.key === p.payKey;
          return (
            <tr key={p.payKey}>
              <td><b>{p.contestShort}</b> <span className="pill">{FORMATS[p.format].short}</span></td>
              <td className="num">{p.size}{p.fieldSize > p.size ? <span className="tiny"> of {p.fieldSize}</span> : null}</td>
              <td className="num">{paid ? money(p.payouts[0]) : '–'}</td><td className="num">{paid || '–'}</td>
              <td className="num">{paid ? money(p.payouts.reduce((a, b) => a + b, 0)) : '–'}</td>
              <td style={{ minWidth: 260, maxWidth: 520 }}>
                {open ? <><textarea rows={3} style={{ width: '100%', font: 'inherit' }} aria-label={`Payouts for ${p.contestShort}`} value={edit.text} onChange={(e) => setEdit({ key: p.payKey, text: e.target.value })} />{parsed.error && <div className="tiny" style={{ color: 'var(--neg-ink)' }}>{parsed.error}</div>}</>
                  : <span className="tiny" style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{paid ? formatPayouts(p.payouts) : <span className="pill flag">missing</span>}{p.payEdited ? ' · entered by you' : ''}</span>}
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>
                {open ? <><button className="btn" disabled={!!parsed.error || !parsed.pays} onClick={() => { setPayouts(p.payKey, edit.text); setEdit(null); }}>Save</button> <button className="btn" onClick={() => setEdit(null)}>Cancel</button></>
                  : <><button className="btn" onClick={() => setEdit({ key: p.payKey, text: formatPayouts(p.payouts) })}>{paid ? 'Edit' : 'Enter'}</button>{p.payEdited ? <> <button className="btn" onClick={() => setPayouts(p.payKey, null)}>Undo</button></> : null}</>}
              </td>
            </tr>);
        })}</tbody>
      </table></div>
    </div>
  );
}
