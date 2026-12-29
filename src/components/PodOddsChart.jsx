import React, { useMemo, useState } from 'react';
import OddsChart from './OddsChart.jsx';
import { Legend } from './charts.jsx';
import { colorVar, money, topTeams } from '../util.js';
import { seriesFor } from '../lab/history.js';
import { etLabel } from '../lab/timeAxis.js';

// Every team's expected payout in this contest, over the week (from the portfolio simulations, recorded as games progressed).
export default function PodOddsChart({ data, result, slots, hist, axis }) {
  const [active, setActive] = useState(null);
  const fmt = data.meta.format, podKey = data.pods[0].id, n = data.teams.length, share = result.teams[0].evBase;
  const shown = useMemo(() => new Set(topTeams(result.teams, n > 12 ? 6 : 12).map((t) => t.name)), [result, n]);
  const series = useMemo(() => data.teams.map((t, i) => {
    if (!shown.has(t.name)) return null;
    const mine = result.teams[i];
    return { id: t.name, name: t.name + (mine.isMe ? ' (you)' : ''), color: colorVar(slots[t.name]), width: mine.isMe ? 2.75 : 2, opacity: !mine.isMe && n > 6 ? 0.6 : 1, points: seriesFor(hist, fmt, podKey + '|' + t.id) };
  }).filter(Boolean), [data, result, slots, hist, fmt, podKey, n, shown]);
  const readings = Math.max(0, ...series.map((s) => s.points.length));
  const legendTeams = data.teams.map((t, i) => ({ name: t.name, isMe: result.teams[i].isMe })).filter((t) => shown.has(t.name));
  const top = Math.max(share, ...series.flatMap((s) => s.points.map((p) => p.p))) * 1.1 || 1;

  return (
    <div className="card">
      <h2>EV over the week</h2>
      {!axis ? <div className="muted">The game schedule hasn't loaded yet, so the time axis can't be drawn. It loads from ESPN a moment after the page opens.</div>
        : readings < 2 ? <div className="muted">Readings are recorded each time the simulations update during games{readings === 1 ? ` (first one: ${etLabel(series.find((s) => s.points.length).points[0].t)})` : ''}, and sets of games that finished while the page was closed are re-simulated automatically, so this fills in on its own.</div>
          : (
            <>
              <div className="cap">Each point is a simulation re-run (the portfolio simulations). Time is squeezed so only game windows take space: a solid tick starts a window, a dashed tick ends it, faint dotted lines are the later kickoffs inside it, and the grey bands are the idle stretches in between. Dotted stretches of a line have no readings in between (the EV at each end was re-simulated for sets of games that finished while the page was closed). The dashed grey line is an equal share of the prizes ({money(share)}).{shown.size < n ? ` Showing you and the best of the ${n} teams by EV.` : ''}</div>
              <OddsChart axis={axis} series={series} active={active} yMax={top} baseline={{ v: share, label: 'equal share' }} label="Expected payout of each team over the week" />
              <Legend teams={legendTeams} slots={slots} active={active} setActive={setActive} />
            </>
          )}
    </div>
  );
}
