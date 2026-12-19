import React, { useMemo, useState } from 'react';
import { useWidth } from './charts.jsx';
import { etDay, etTime, etLabel } from '../lab/timeAxis.js';
import { pct } from '../util.js';

// Lines over the week on the game-time axis (see lab/timeAxis.js): idle stretches between games are squeezed into thin breaks,
// each game window is labelled with its start and end, and the faint ticks inside a window are the later kickoffs.
//   series = [{ id, name, color, width?, opacity?, points: [{ t, p }] }]
export default function OddsChart({ axis, series, yMax = 1, yTicks = [0, 0.25, 0.5, 0.75, 1], fmtTick = (v) => pct(v, 0), fmtTip = (v) => pct(v, 1), baseline = null, active = null, label, height = 270 }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = height, m = { l: 42, r: 14, t: 14, b: 46 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const px = (x) => m.l + (x / axis.total) * iw;
  const py = (v) => m.t + ih - (Math.min(v, yMax) / yMax) * ih;
  const xs = (t) => px(axis.xOf(t));
  const times = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b), [series]);
  const now = Date.now();
  const showNow = now >= axis.first - 12 * 3600000 && now <= axis.last + 12 * 3600000;

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x < m.l - 4 || x > m.l + iw + 4 || !times.length) { setHover(null); return; }
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(xs(times[i]) - x) < Math.abs(xs(times[best]) - x)) best = i;
    setHover(times[best]);
  };
  const valueAt = (s, t) => { let v = null; for (const p of s.points) { if (p.t <= t) v = p.p; else break; } return v; };
  // a stretch with no readings in it (the page wasn't open, or it predates the recording) is drawn dashed instead of as a smooth path
  const GAP_UNITS = 1.75;
  const paths = (pts) => {
    let solid = '', dashed = '';
    for (let i = 1; i < pts.length; i++) {
      const seg = `M${xs(pts[i - 1].t).toFixed(1)},${py(pts[i - 1].p).toFixed(1)}L${xs(pts[i].t).toFixed(1)},${py(pts[i].p).toFixed(1)}`;
      if (axis.xOf(pts[i].t) - axis.xOf(pts[i - 1].t) > GAP_UNITS) dashed += seg; else solid += seg;
    }
    return { solid, dashed };
  };
  const wins = axis.windows;

  return (
    <div>
      <div className="chart" ref={ref}>
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {/* breaks between game windows */}
          {wins.slice(0, -1).map((win, i) => {
            const a = px(win.x1), b = px(wins[i + 1].x0), mid = (a + b) / 2;
            return (
              <g key={'b' + i}>
                <rect x={a} y={m.t} width={Math.max(0, b - a)} height={ih} fill="var(--surface-2)" />
                <path d={`M${mid - 3},${m.t + ih + 4} l6,-8 M${mid - 3},${m.t + ih + 9} l6,-8`} stroke="var(--text-tertiary)" strokeWidth="1.25" fill="none" />
              </g>
            );
          })}
          <g className="axis">
            {yTicks.map((v) => (<g key={v}><line className="gridline" x1={m.l} x2={m.l + iw} y1={py(v)} y2={py(v)} /><text x={m.l - 6} y={py(v) + 4} textAnchor="end">{fmtTick(v)}</text></g>))}
            <line x1={m.l} x2={m.l + iw} y1={m.t + ih} y2={m.t + ih} />
          </g>
          {/* later kickoffs inside a window, then window start / end ticks and labels */}
          {wins.map((win, i) => win.kicks.slice(1).map((k) => <line key={`k${i}-${k}`} x1={px(win.x0 + (k - win.start) / 3600000)} x2={px(win.x0 + (k - win.start) / 3600000)} y1={m.t} y2={m.t + ih} stroke="var(--grid)" strokeDasharray="2 3" />))}
          {wins.map((win, i) => {
            const a = px(win.x0), b = px(win.x1), wide = b - a >= 96;
            return (
              <g key={'w' + i} fontSize="10.5" fill="var(--text-secondary)">
                <line x1={a} x2={a} y1={m.t} y2={m.t + ih + 5} stroke="var(--text-tertiary)" strokeWidth="1" />
                <line x1={b} x2={b} y1={m.t} y2={m.t + ih + 5} stroke="var(--text-tertiary)" strokeWidth="1" strokeDasharray="3 2" />
                <text x={a + 3} y={m.t + ih + 20}>{etDay(win.start)}</text>
                <text x={a + 3} y={m.t + ih + 33}>{etTime(win.start)}</text>
                {wide && etDay(win.end) !== etDay(win.start) && <text x={b - 3} y={m.t + ih + 20} textAnchor="end">{etDay(win.end)}</text>}
                {wide && <text x={b - 3} y={m.t + ih + 33} textAnchor="end">{etTime(win.end)}</text>}
              </g>
            );
          })}
          {showNow && <g><line x1={xs(now)} x2={xs(now)} y1={m.t} y2={m.t + ih} stroke="var(--accent)" strokeDasharray="4 3" strokeWidth="1" /><text x={xs(now) + 3} y={m.t + 9} fontSize="10" fill="var(--accent)">now</text></g>}
          {baseline && <g><line x1={m.l} x2={m.l + iw} y1={py(baseline.v)} y2={py(baseline.v)} stroke="var(--text-tertiary)" strokeDasharray="5 4" /><text x={m.l + iw - 2} y={py(baseline.v) - 4} textAnchor="end" fontSize="10.5" fill="var(--text-secondary)">{baseline.label}</text></g>}
          {series.map((s) => {
            const dim = active && active !== s.id;
            const last = s.points[s.points.length - 1];
            return (
              <g key={s.id} opacity={dim ? 0.15 : (s.opacity === undefined ? 1 : s.opacity)}>
                {s.points.length > 1 && (() => { const pp = paths(s.points), sw = active === s.id ? (s.width || 2) + 0.75 : (s.width || 2); return (<>
                  {pp.solid && <path d={pp.solid} fill="none" stroke={s.color} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" />}
                  {pp.dashed && <path d={pp.dashed} fill="none" stroke={s.color} strokeWidth={sw} strokeDasharray="2 5" strokeLinecap="round" opacity="0.8" />}
                </>); })()}
                {last && <circle cx={xs(last.t)} cy={py(last.p)} r="3.5" fill={s.color} stroke="var(--surface-1)" strokeWidth="2" />}
              </g>
            );
          })}
          {hover !== null && <line x1={xs(hover)} x2={xs(hover)} y1={m.t} y2={m.t + ih} stroke="var(--text-secondary)" strokeWidth="1" />}
        </svg>
        {hover !== null && (
          <div className="tip" style={{ left: Math.max(4, Math.min(xs(hover) + 12, w - 200)), top: 8 }}>
            <div className="t">{etLabel(hover)}</div>
            {series.map((s) => ({ s, v: valueAt(s, hover) })).filter((x) => x.v !== null).sort((a, b) => b.v - a.v).map(({ s, v }) => (
              <div className="r" key={s.id}><span><span className="dot" style={{ background: s.color }} />{s.name}</span><span className="num">{fmtTip(v)}</span></div>
            ))}
          </div>
        )}
      </div>
      <details className="tiny" style={{ marginTop: 6 }}>
        <summary>Show the latest readings as a table</summary>
        <div className="tbl-wrap"><table className="tbl">
          <thead><tr><th>Time</th>{series.map((s) => <th key={s.id} className="num">{s.name}</th>)}</tr></thead>
          <tbody>{times.slice(-12).reverse().map((t) => (<tr key={t}><td>{etLabel(t)}</td>{series.map((s) => { const v = valueAt(s, t); return <td key={s.id} className="num">{v === null ? '–' : fmtTip(v)}</td>; })}</tr>))}</tbody>
        </table></div>
      </details>
    </div>
  );
}

// A tiny version of the line for one team (rows of the live board), on the same game-time axis.
export function Spark({ axis, points, width = 120, height = 28, color = 'var(--accent)' }) {
  if (!points || points.length < 2) return <span className="tiny">–</span>;
  const lo0 = Math.min(...points.map((p) => p.p)), hi0 = Math.max(...points.map((p) => p.p));
  let lo = Math.max(0, lo0 - 0.04), hi = Math.min(1, hi0 + 0.04);
  if (hi - lo < 0.2) { const c = (hi + lo) / 2; lo = Math.max(0, c - 0.1); hi = Math.min(1, lo + 0.2); lo = Math.max(0, hi - 0.2); }
  const x = (t) => 2 + (axis.xOf(t) / axis.total) * (width - 4);
  const y = (v) => 3 + (1 - (v - lo) / (hi - lo)) * (height - 6);
  const last = points[points.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Advance chance ${pct(points[0].p, 0)} to ${pct(last.p, 0)}`} style={{ display: 'block' }}>
      <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.p).toFixed(1)}`).join('')} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" />
      <circle cx={x(last.t)} cy={y(last.p)} r="2.75" fill={color} stroke="var(--surface-1)" strokeWidth="1.5" />
    </svg>
  );
}
