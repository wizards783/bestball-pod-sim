import React, { useEffect, useRef, useState } from 'react';
import { colorVar, pct, smooth, cutName } from '../util.js';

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

export function Owners({ names, slots }) {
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

// Overlaid score distributions for every team in the pod, with the advancement-cutoff band.
export function DensityChart({ result, slots, active, setActive }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 260, m = { l: 36, r: 12, t: 12, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const { edges, teams, bar } = result;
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
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Distribution of best-ball team scores for each team in the pod" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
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

// P(advance) as a function of the team's own score.
export function AdvanceCurve({ team, result, color }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 220, m = { l: 40, r: 12, t: 10, b: 28 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const { edges } = result;
  const step = edges[1] - edges[0];
  const pts = team.advByScore.map((v, i) => (v === null ? null : { s: edges[i] + step / 2, v })).filter(Boolean);
  const x = (v) => m.l + ((v - edges[0]) / (edges[edges.length - 1] - edges[0])) * iw;
  const y = (v) => m.t + ih - v * ih;
  const cross = (lvl) => { for (let i = 1; i < pts.length; i++) if (pts[i - 1].v < lvl && pts[i].v >= lvl) { const f = (lvl - pts[i - 1].v) / (pts[i].v - pts[i - 1].v); return pts[i - 1].s + f * (pts[i].s - pts[i - 1].s); } return null; };
  const need = [0.25, 0.5, 0.75, 0.9].map((l) => [l, cross(l)]);
  const ticks = []; for (let v = Math.ceil(edges[0] / 20) * 20; v <= edges[edges.length - 1]; v += 20) ticks.push(v);
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const sc = edges[0] + ((px - m.l) / iw) * (edges[edges.length - 1] - edges[0]);
    let best = null; for (const p of pts) if (!best || Math.abs(p.s - sc) < Math.abs(best.s - sc)) best = p;
    setHover(best);
  };
  return (
    <div>
      <div className="chart" ref={ref}>
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Chance ${team.name} finishes top two given its own score`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <g className="axis">
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (<g key={v}><line className="gridline" x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} /><text x={m.l - 6} y={y(v) + 4} textAnchor="end">{Math.round(v * 100)}%</text></g>))}
            {ticks.map((v) => (<text key={v} x={x(v)} y={h - 8} textAnchor="middle">{v}</text>))}
          </g>
          <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.s).toFixed(1)},${y(p.v).toFixed(1)}`).join('')} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
          {hover && <g><line x1={x(hover.s)} x2={x(hover.s)} y1={m.t} y2={m.t + ih} stroke="var(--text-secondary)" /><circle cx={x(hover.s)} cy={y(hover.v)} r="4.5" fill={color} stroke="var(--surface-1)" strokeWidth="2" /></g>}
        </svg>
        {hover && (<div className="tip" style={{ left: Math.min(x(hover.s) + 12, w - 170), top: 10 }}><div className="t">Score {Math.round(hover.s - step / 2)}–{Math.round(hover.s + step / 2)}</div><div className="r"><span>Chance to advance</span><b className="num">{pct(hover.v, 0)}</b></div></div>)}
      </div>
      <div className="chips">
        {need.map(([l, s]) => (<span className="chip" key={l}>{Math.round(l * 100)}% to advance at <b>{s ? Math.round(s) : '–'}</b> pts</span>))}
      </div>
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

// Distribution of "how many of my teams advance": simulated (with shared NFL outcomes across pods),
// vs. the same count if every pod were independent, vs. a baseline where every team is equally strong.
export function AdvHistChart({ sim, indep, base }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const h = 270, m = { l: 40, r: 12, t: 14, b: 38 };
  const iw = w - m.l - m.r, ih = h - m.t - m.b;
  const len = sim.length;
  const at = (a, i) => a[i] || 0;
  const live = (i) => Math.max(at(sim, i), at(indep, i), at(base, i)) >= 0.0008;
  let lo = 0, hi = len - 1;
  while (lo < hi && !live(lo)) lo++;
  while (hi > lo && !live(hi)) hi--;
  lo = Math.max(0, lo - 1); hi = Math.min(len - 1, hi + 1);
  const n = hi - lo + 1;
  const ymax = Math.max(...Array.from({ length: n }, (_, j) => Math.max(at(sim, lo + j), at(indep, lo + j), at(base, lo + j)))) * 1.12;
  const bw = iw / n;
  const cx = (i) => m.l + (i - lo + 0.5) * bw;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  const line = (a) => Array.from({ length: n }, (_, j) => `${j ? 'L' : 'M'}${cx(lo + j).toFixed(1)},${y(at(a, lo + j)).toFixed(1)}`).join('');
  const step = n > 30 ? 5 : n > 16 ? 2 : 1;
  const ticks = []; for (let i = lo; i <= hi; i++) if (i % step === 0) ticks.push(i);
  const mean = sim.reduce((s, v, i) => s + v * i, 0);
  let cum = 0; const cge = sim.map((_, i) => { let s = 0; for (let j = i; j < len; j++) s += sim[j]; return s; });
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - m.l) / bw) + lo;
    setHover(i >= lo && i <= hi ? { i, px: cx(i) } : null);
  };
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Distribution of the number of your teams that advance" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <g className="axis">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => { const v = ymax * f; return (<g key={f}><line className="gridline" x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} opacity="0.5" /><text x={m.l - 6} y={y(v) + 4} textAnchor="end">{(v * 100).toFixed(0)}%</text></g>); })}
          <line x1={m.l} x2={m.l + iw} y1={m.t + ih} y2={m.t + ih} />
          {ticks.map((i) => <text key={i} x={cx(i)} y={h - 20} textAnchor="middle">{i}</text>)}
          <text x={m.l + iw / 2} y={h - 4} textAnchor="middle">number of your teams that advance</text>
        </g>
        {Array.from({ length: n }, (_, j) => { const i = lo + j; return <rect key={i} x={cx(i) - Math.max(2, bw * 0.34)} width={Math.max(4, bw * 0.68)} y={y(at(sim, i))} height={m.t + ih - y(at(sim, i))} rx="2" fill="var(--series-1)" opacity={hover && hover.i !== i ? 0.55 : 0.95} />; })}
        <path d={line(indep)} fill="none" stroke="var(--series-2)" strokeWidth="2" strokeLinejoin="round" />
        {Array.from({ length: n }, (_, j) => <circle key={j} cx={cx(lo + j)} cy={y(at(indep, lo + j))} r="3" fill="var(--series-2)" stroke="var(--surface-1)" strokeWidth="2" />)}
        <path d={line(base)} fill="none" stroke="var(--text-secondary)" strokeWidth="1.75" strokeDasharray="5 4" strokeLinejoin="round" />
        <line x1={m.l + (mean - lo + 0.5) * bw} x2={m.l + (mean - lo + 0.5) * bw} y1={m.t} y2={m.t + ih} stroke="var(--series-1)" strokeDasharray="2 3" />
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.min(hover.px + 14, w - 230), top: 8 }}>
          <div className="t">{hover.i} of your teams advance</div>
          <div className="r"><span><span className="dot" style={{ background: 'var(--series-1)' }} />Simulated</span><span className="num">{pct(at(sim, hover.i), 1)}</span></div>
          <div className="r"><span><span className="dot" style={{ background: 'var(--series-2)' }} />If pods were independent</span><span className="num">{pct(at(indep, hover.i), 1)}</span></div>
          <div className="r"><span><span className="dot" style={{ background: 'var(--text-secondary)' }} />Equal-strength baseline</span><span className="num">{pct(at(base, hover.i), 1)}</span></div>
          <div className="r"><span>At least {hover.i}</span><span className="num">{pct(cge[hover.i], 0)}</span></div>
        </div>
      )}
    </div>
  );
}
