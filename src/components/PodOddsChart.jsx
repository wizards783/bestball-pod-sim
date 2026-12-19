import React, { useMemo, useState } from 'react';
import OddsChart from './OddsChart.jsx';
import { Legend } from './charts.jsx';
import { colorVar, advShort } from '../util.js';
import { seriesFor } from '../lab/history.js';
import { etLabel } from '../lab/timeAxis.js';

// Every team's chance to advance in this pod, over the week (from the portfolio simulations, recorded as games progressed).
export default function PodOddsChart({ data, result, slots, hist, axis }) {
  const [active, setActive] = useState(null);
  const fmt = data.meta.format, podKey = data.pods[0].id, k = data.pods[0].meta.k, n = data.teams.length;
  const series = useMemo(() => data.teams.map((t, i) => {
    const mine = result.teams[i];
    return { id: t.name, name: t.name + (mine.isMe ? ' (you)' : ''), color: colorVar(slots[t.name]), width: mine.isMe ? 2.75 : 2, opacity: !mine.isMe && n > 6 ? 0.6 : 1, points: seriesFor(hist, fmt, podKey + '|' + t.id) };
  }), [data, result, slots, hist, fmt, podKey, n]);
  const readings = Math.max(0, ...series.map((s) => s.points.length));
  const legendTeams = data.teams.map((t, i) => ({ name: t.name, isMe: result.teams[i].isMe }));

  return (
    <div className="card">
      <h2>Chance to {k === 1 ? 'win' : `finish ${advShort(k)}`} over the week</h2>
      {!axis ? <div className="muted">The game schedule hasn't loaded yet, so the time axis can't be drawn. It loads from ESPN a moment after the page opens.</div>
        : readings < 2 ? <div className="muted">Readings are recorded each time the simulations update during games{readings === 1 ? ` (first one: ${etLabel(series.find((s) => s.points.length).points[0].t)})` : ''}, and sets of games that finished while the page was closed are re-simulated automatically, so this fills in on its own.</div>
          : (
            <>
              <div className="cap">Each point is a simulation re-run (the portfolio simulations). Time is squeezed so only game windows take space: a solid tick starts a window, a dashed tick ends it, faint dotted lines are the later kickoffs inside it, and the grey bands are the idle stretches in between. Dotted stretches of a line have no readings in between (the odds at each end were re-simulated for sets of games that finished while the page was closed). The dashed grey line is the even-odds level ({(k / n * 100).toFixed(0)}%).</div>
              <OddsChart axis={axis} series={series} active={active} baseline={{ v: k / n, label: 'even odds' }} label={`Chance each team in the pod ${k === 1 ? 'wins' : 'finishes in the top ' + k} over the week`} />
              <Legend teams={legendTeams} slots={slots} active={active} setActive={setActive} />
            </>
          )}
    </div>
  );
}
