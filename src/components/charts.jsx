import React, { useEffect, useRef, useState } from 'react';
import { colorVar, money, moneyK, niceMoneyTicks, pct, smooth, cutName } from '../util.js';

export function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((es) => setW(Math.max(280, Math.floor(es[0].contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// Who rosters a player: a dot per team in a pod, or "37 / 300 · 12%" in a bigger field, where dots can't be told apart.
export const DOT_FIELD = 12;
export function Owners({ names, slots }) {
  const n = Object.keys(slots).length;
  if (n > DOT_FIELD) {
    const share = (names.length / n) * 100;
    return <span className="tiny num" style={{ whiteSpace: 'nowrap', fontWeight: 400 }} title={`On ${names.length} of ${n} teams`}>{names.length} / {n} · {share > 0 && share < 1 ? '<1' : Math.round(share)}%</span>;
  }
  return (
    <span className="owners" aria-label={'Owned by ' + names.join(', ')}>
      {names.map((n) => (
        <span key={n} className="dot" title={n} style={{ background: colorVar(slots[n]), width: 8, height: 8 }} />
      ))}
    </span>
  );
}

export function Legend({ teams, slots, active, setActive }) {
  return (
    <div className="legend" role="group" aria-label="Teams">
      {teams.map((t) => (
        <button key={t.name} aria-pressed={active === t.name} onMouseEnter={() => setActive(t.name)} onMouseLeave={() => setActive(null)}
          onFocus={() => setActive(t.name)} onBlur={() => setActive(null)}>
          <span className="sw" style={{ background: colorVar(slots[t.name]) }} />
          {t.name}{t.isMe ? ' (you)' : ''}
        </button>
      ))}
    </div>
  );
}

// Overlaid score distributions for every team in the pod, with the band for the winning score. show = names to draw (all if not given).
export function DensityChart({ result, slots, active, setActive, show }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 260, m = { l: 36, r: 12, t: 12, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const { edges, bar } = result;
  const teams = show ? result.teams.filter((t) => show.has(t.name)) : result.teams;
  const step = edges[1] - edges[0];
  const centers = edges.slice(0, -1).map((e) => e + step / 2);
  const sm = teams.map((t) => smooth(t.hist));
  const ymax = Math.max(...sm.map((a) => Math.max(...a.slice(1, -1)))) * 1.08;
  const x = (v) => m.l + ((v - edges[0]) / (edges[edges.length - 1] - edges[0])) * iw;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  const path = (arr) => arr.slice(1, -1).map((v, i) => `${i ? 'L' : 'M'}${x(centers[i + 1]).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = []; for (let v = Math.ceil(edges[0] / 20) * 20; v <= edges[edges.length - 1]; v += 20) ticks.push(v);
  const ccdf = teams.map((t) => { const out = []; let s = 0; for (let i = t.hist.length - 1; i >= 0; i--) { s += t.hist[i]; out[i] = s; } return out; });

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const sc = edges[0] + ((px - m.l) / iw) * (edges[edges.length - 1] - edges[0]);
    if (sc < edges[0] || sc > edges[edges.length - 1]) { setHover(null); return; }
    setHover({ sc, px, bin: Math.max(0, Math.min(centers.length - 1, Math.floor((sc - edges[0]) / step))) });
  };
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Distribution of best-ball team scores for each team" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <rect x={x(bar.q[1])} y={m.t} width={x(bar.q[3]) - x(bar.q[1])} height={ih} fill="var(--text-tertiary)" opacity="0.14" />
        <line x1={x(bar.q[2])} x2={x(bar.q[2])} y1={m.t} y2={m.t + ih} stroke="var(--text-tertiary)" strokeDasharray="4 3" />
        <text x={x(bar.q[2]) + 4} y={m.t + 10} fontSize="11" fill="var(--text-secondary)">{cutName(teams[0].k)} score: median {bar.q[2].toFixed(0)}</text>
        <g className="axis">
          {ticks.map((v) => (<g key={v}><line className="gridline" x1={x(v)} x2={x(v)} y1={m.t} y2={m.t + ih} opacity="0.5" /><text x={x(v)} y={h - 8} textAnchor="middle">{v}</text></g>))}
          <line x1={m.l} x2={m.l + iw} y1={m.t + ih} y2={m.t + ih} />
          <text x={m.l + iw / 2} y={h - 0} textAnchor="middle" opacity="0">pts</text>
        </g>
        {teams.map((t, i) => {
          const dim = active && active !== t.name;
          return <path key={t.name} d={path(sm[i])} fill="none" stroke={colorVar(slots[t.name])} strokeWidth={active === t.name || (!active && t.isMe) ? 2.75 : 2} opacity={dim ? 0.15 : (!active && !t.isMe && teams.length > 6 ? 0.6 : 1)} strokeLinejoin="round" onMouseEnter={() => setActive(t.name)} />;
        })}
        {hover && <line x1={hover.px} x2={hover.px} y1={m.t} y2={m.t + ih} stroke="var(--text-secondary)" strokeWidth="1" />}
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.min(hover.px + 12, w - 190), top: 8 }}>
          <div className="t">Team score ≈ {Math.round(hover.sc)}</div>
          {teams.map((t, i) => (
            <div className="r" key={t.name}><span><span className="dot" style={{ background: colorVar(slots[t.name]) }} />{t.name}</span><span className="num">P(≥ {Math.round(edges[hover.bin])}) {pct(ccdf[i][hover.bin], 0)}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

// Expected and median payout as a function of the team's own score.
export function PayoutCurve({ team, result, color }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 230, m = { l: 48, r: 12, t: 10, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const { edges } = result;
  const step = edges[1] - edges[0];
  const pts = team.payByScore.map((v, i) => (v === null ? null : { s: edges[i] + step / 2, v, med: team.medByScore[i] })).filter(Boolean);
  if (pts.length < 2) return <div className="muted">Not enough spread in this team's score to draw a curve.</div>;
  const ymax = Math.max(0.01, ...pts.map((p) => Math.max(p.v, p.med))) * 1.06;
  const x = (v) => m.l + ((v - edges[0]) / (edges[edges.length - 1] - edges[0])) * iw;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  const line = (k) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.s).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  const reach = (goal) => { const p = pts.find((q) => q.v >= goal); return p ? Math.round(p.s) : null; };
  const goals = [1, 2, 5].map((k) => [k, reach(team.evBase * k)]);
  const ticks = []; for (let v = Math.ceil(edges[0] / 20) * 20; v <= edges[edges.length - 1]; v += 20) ticks.push(v);
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const sc = edges[0] + ((e.clientX - r.left - m.l) / iw) * (edges[edges.length - 1] - edges[0]);
    let best = null; for (const p of pts) if (!best || Math.abs(p.s - sc) < Math.abs(best.s - sc)) best = p;
    setHover(best);
  };
  return (
    <div>
      <div className="chart" ref={ref}>
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Average and median payout for ${team.name} given its own score`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <g className="axis">
            {niceMoneyTicks(ymax).map((v) => (<g key={v}><line className="gridline" x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} /><text x={m.l - 6} y={y(v) + 4} textAnchor="end">{moneyK(v)}</text></g>))}
            {ticks.map((v) => (<text key={v} x={x(v)} y={h - 8} textAnchor="middle">{v}</text>))}
          </g>
          <path d={line('med')} fill="none" stroke="var(--text-secondary)" strokeWidth="1.75" strokeDasharray="5 4" strokeLinejoin="round" />
          <path d={line('v')} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
          {hover && <g><line x1={x(hover.s)} x2={x(hover.s)} y1={m.t} y2={m.t + ih} stroke="var(--text-secondary)" /><circle cx={x(hover.s)} cy={y(hover.v)} r="4.5" fill={color} stroke="var(--surface-1)" strokeWidth="2" /></g>}
        </svg>
        {hover && (<div className="tip" style={{ left: Math.max(4, Math.min(x(hover.s) + 12, w - 170)), top: 10 }}><div className="t">Score {Math.round(hover.s - step / 2)}–{Math.round(hover.s + step / 2)}</div><div className="r"><span>Average payout</span><b className="num">{money(hover.v)}</b></div><div className="r"><span>Median payout</span><b className="num">{money(hover.med)}</b></div></div>)}
      </div>
      <div className="legend">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="sw" style={{ background: color }} />Average payout</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="sw" style={{ background: 'var(--text-secondary)' }} />Median payout (dashed)</span>
      </div>
      {team.evBase > 0 && <div className="chips">{goals.filter(([, s]) => s !== null).map(([k, s]) => (<span className="chip" key={k}>Averages {money(team.evBase * k)}{k === 1 ? ' (an equal share)' : ` (${k}× share)`} at <b>{s === null ? '–' : `about ${s}`}</b> pts</span>))}</div>}
    </div>
  );
}

// Generic score-distribution chart: series = [{name, color, hist, mean?}], optional shaded band for the first series.
export function SeriesDensity({ edges, series, band, label }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 240, m = { l: 34, r: 12, t: 12, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const step = edges[1] - edges[0];
  const centers = edges.slice(0, -1).map((e) => e + step / 2);
  const sm = series.map((s) => smooth(s.hist));
  const ymax = Math.max(...sm.map((a) => Math.max(...a.slice(1, -1)))) * 1.1;
  const x = (v) => m.l + ((v - edges[0]) / (edges[edges.length - 1] - edges[0])) * iw;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  const path = (arr) => arr.slice(1, -1).map((v, i) => `${i ? 'L' : 'M'}${x(centers[i + 1]).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = []; for (let v = Math.ceil(edges[0] / 20) * 20; v <= edges[edges.length - 1]; v += 20) ticks.push(v);
  const ccdf = series.map((s) => { const out = []; let acc = 0; for (let i = s.hist.length - 1; i >= 0; i--) { acc += s.hist[i]; out[i] = acc; } return out; });
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const sc = edges[0] + ((px - m.l) / iw) * (edges[edges.length - 1] - edges[0]);
    if (sc < edges[0] || sc > edges[edges.length - 1]) { setHover(null); return; }
    setHover({ px, sc, bin: Math.max(0, Math.min(centers.length - 1, Math.floor((sc - edges[0]) / step))) });
  };
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label || 'Score distribution'} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {band && <rect x={x(band[0])} y={m.t} width={Math.max(0, x(band[1]) - x(band[0]))} height={ih} fill="var(--text-tertiary)" opacity="0.14" />}
        <g className="axis">
          {ticks.map((v) => (<g key={v}><line className="gridline" x1={x(v)} x2={x(v)} y1={m.t} y2={m.t + ih} opacity="0.5" /><text x={x(v)} y={h - 8} textAnchor="middle">{v}</text></g>))}
          <line x1={m.l} x2={m.l + iw} y1={m.t + ih} y2={m.t + ih} />
        </g>
        {series.map((s, i) => (
          <g key={s.name}>
            <path d={path(sm[i])} fill="none" stroke={s.color} strokeWidth={i === 0 ? 2.75 : 2} strokeLinejoin="round" />
            {s.mean !== undefined && <line x1={x(s.mean)} x2={x(s.mean)} y1={m.t} y2={m.t + ih} stroke={s.color} strokeDasharray="4 3" opacity="0.8" />}
          </g>
        ))}
        {hover && <line x1={hover.px} x2={hover.px} y1={m.t} y2={m.t + ih} stroke="var(--text-secondary)" />}
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.min(hover.px + 12, w - 190), top: 8 }}>
          <div className="t">Score ≈ {Math.round(hover.sc)}</div>
          {series.map((s, i) => (<div className="r" key={s.name}><span><span className="dot" style={{ background: s.color }} />{s.name}</span><span className="num">P(≥ {Math.round(edges[hover.bin])}) {pct(ccdf[i][hover.bin], 0)}</span></div>))}
        </div>
      )}
    </div>
  );
}

