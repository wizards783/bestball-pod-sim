import React, { useState } from 'react';
import { useWidth } from './charts.jsx';
import { money, moneyK, pct, placeRange } from '../util.js';

// Distribution of simulated winnings. stats = payoutStats() from the engine. Wide ranges use a log dollar axis (equal steps = equal
// multiples), so a $50 minimum and a $50,000 first prize both stay readable; $0 weeks get their own bar on the left.
export function PayoutHist({ stats, label }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const { bins, pZero, ev, med, log } = stats;
  if (!bins.length) return <div className="muted">Every simulated week pays $0.</div>;
  const h = 270, m = { l: 44, r: 14, t: 30, b: 42 };
  const zw = pZero > 0 ? 46 : 0, x0 = m.l + zw, iw = w - x0 - m.r, ih = h - m.t - m.b;
  const lo = bins[0].lo, hi = bins[bins.length - 1].hi;
  const x = (v) => x0 + (log ? Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo) : (Math.max(v, lo) - lo) / (hi - lo)) * iw;
  const ymax = Math.max(pZero, ...bins.map((b) => b.p)) * 1.1;
  const y = (v) => m.t + ih - (v / ymax) * ih;
  const ticks = [];
  if (log) { for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const k of (hi / lo > 300 ? [1, 3] : [1, 2, 5])) { const v = k * 10 ** e; if (v >= lo * 0.999 && v <= hi * 1.001) ticks.push(v); } }
  else for (let i = 0; i <= 5; i++) ticks.push(lo + ((hi - lo) * i) / 5);
  const atLeast = bins.map((_, i) => bins.slice(i).reduce((s, b) => s + b.p, 0));
  const pos = (v) => (v <= 0 && zw ? m.l + (zw - 10) / 2 : x(v));
  const mark = (v, name, color, dash, row) => { const px = pos(v), right = px > w - 130; return (
    <g><line x1={px} x2={px} y1={m.t - 4} y2={m.t + ih} stroke={color} strokeWidth="1.75" strokeDasharray={dash} />
      <text x={px + (right ? -4 : 4)} y={11 + row * 13} textAnchor={right ? 'end' : 'start'} fontSize="11.5" fontWeight="600" fill="var(--text-primary)">{name} {money(v)}</text></g>); };
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), px = e.clientX - r.left;
    if (zw && px >= m.l && px < x0 - 4) { setHover({ zero: true, px }); return; }
    const i = bins.findIndex((b) => px >= x(b.lo) && px < x(b.hi)); setHover(i < 0 ? null : { i, px });
  };
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label || `Distribution of winnings: average ${money(ev)}, median ${money(med)}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <g className="axis">
          {[0, 0.5, 1].map((f) => <g key={f}><line className="gridline" x1={m.l} x2={w - m.r} y1={y(ymax * f)} y2={y(ymax * f)} opacity="0.5" /><text x={m.l - 6} y={y(ymax * f) + 4} textAnchor="end">{(ymax * f * 100).toFixed(ymax < 0.1 ? 1 : 0)}%</text></g>)}
          <line x1={m.l} x2={w - m.r} y1={m.t + ih} y2={m.t + ih} />
          {zw > 0 && <text x={m.l + (zw - 10) / 2} y={h - 24} textAnchor="middle">$0</text>}
          {ticks.map((v) => <text key={v} x={x(v)} y={h - 24} textAnchor="middle">{moneyK(v)}</text>)}
          <text x={x0 + iw / 2} y={h - 5} textAnchor="middle">total payout{log ? ' (each step is a multiple, not a fixed amount)' : ''}</text>
        </g>
        {zw > 0 && <rect x={m.l + 4} width={zw - 18} y={y(pZero)} height={m.t + ih - y(pZero)} rx="2" fill="var(--text-tertiary)" />}
        {bins.map((b, i) => <rect key={i} x={x(b.lo) + 0.75} width={Math.max(1, x(b.hi) - x(b.lo) - 1.5)} y={y(b.p)} height={m.t + ih - y(b.p)} rx="2" fill="var(--series-1)" opacity={hover && hover.i !== i ? 0.55 : 0.95} />)}
        {mark(med, 'Median', 'var(--text-secondary)', '3 3', 0)}
        {mark(ev, 'EV', 'var(--series-2)', undefined, 1)}
      </svg>
      {hover && (
        <div className="tip" style={{ left: Math.max(4, Math.min(hover.px + 14, w - 220)), top: 34 }}>
          {hover.zero ? <><div className="t">$0</div><div className="r"><span>Chance</span><span className="num">{pct(pZero, 1)}</span></div></>
            : <><div className="t">{money(bins[hover.i].lo)} to {money(bins[hover.i].hi)}</div>
              <div className="r"><span>Chance</span><span className="num">{pct(bins[hover.i].p, 1)}</span></div>
              <div className="r"><span>This much or more</span><span className="num">{pct(atLeast[hover.i], 1)}</span></div></>}
        </div>
      )}
    </div>
  );
}

// One team's chance of each payout, as a table: places, payout, chance, and how much of the EV comes from it.
export function PayoutTable({ team }) {
  const d = team.payDist || [];
  const max = Math.max(0.0001, ...d.map((t) => t.p));
  let cum = 0;
  return (
    <div className="tbl-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
      <table className="tbl">
        <thead><tr><th>Finish</th><th className="num">Pays</th><th style={{ minWidth: 90 }}>Chance</th><th className="num" /><th className="num" title="Chance of finishing here or better">Or better</th><th className="num" title="Payout x chance: how much of the EV comes from these places">Adds to EV</th></tr></thead>
        <tbody>{d.map((t) => { cum += t.p; const here = cum >= 0.5 && cum - t.p < 0.5; return (
          <tr key={t.from} className={here ? 'sel' : ''}>
            <td style={{ whiteSpace: 'nowrap' }}>{placeRange(t)}{here ? <span className="tiny"> · median</span> : null}</td>
            <td className="num"><b>{money(t.pay)}</b></td>
            <td><div className="track" style={{ height: 10 }}><div className="fill" style={{ width: `${(t.p / max) * 100}%`, background: 'var(--series-1)' }} /></div></td>
            <td className="num">{t.p > 0 && t.p < 0.0005 ? '<0.1%' : pct(t.p, 1)}</td>
            <td className="num">{pct(Math.min(1, cum), 1)}</td>
            <td className="num">{money(t.p * t.pay)}</td>
          </tr>); })}</tbody>
      </table>
    </div>
  );
}
