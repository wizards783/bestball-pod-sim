import React, { useMemo } from 'react';
import { FORMATS } from '../lab/labData.js';
import { headline, MIN_OPP } from '../sim/needs.js';
import { etLabel } from '../lab/timeAxis.js';
import { liveSummary } from '../data/live.js';
import { bestBallLineup } from '../lab/standings.js';
import { num, pct } from '../util.js';

const r1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const signed = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1);

// "What you need": once only a couple of games are left, what has to happen in each pod that is still live, compared against the
// opponents who are themselves in the running (25%+): your remaining players vs. theirs.
export default function Needs({ items, status, refresh, cfg, setCfg, live, active, selectTeam, goTo, formatsPresent }) {
  const gs = liveSummary(live);
  const left = Object.values((live && live.games) || {}).filter((g) => g.state !== 'post').sort((a, b) => a.start - b.start);
  const goal = cfg.goal;

  if (!active) {
    return (
      <div className="card">
        <h2>What you need</h2>
        <p>This tab unlocks when only two games are left. Then, for each pod where you still have a real chance, it spells out what has to happen: which of your players needs how many points, which opponent players you need held down, and which matchups decide it.</p>
        <p><b>{gs.final} of {gs.total || '?'}</b> games are final{gs.total ? `; it unlocks at ${gs.total - 2}.` : ' (the schedule has not loaded yet).'}</p>
        <p className="tiny"><button type="button" className="linkbtn" onClick={() => setCfg({ ...cfg, preview: true })}>Preview it now</button>: with many games left the answers are broad and the pass over your pods takes a while.</p>
      </div>
    );
  }

  const shown = items.filter((i) => cfg.fmt === 'all' || i.fmt === cfg.fmt);
  const pending = shown.filter((i) => !i.res).length;
  const goalName = goal === 'win' ? 'win' : 'advance';
  return (
    <div>
      <div className="controls" style={{ marginTop: 0 }}>
        <h2 style={{ margin: 0 }}>What you need</h2>
        {!gs.total || gs.total - gs.final > 2 ? <span className="pill flag">preview</span> : null}
        <div className="seg" role="group" aria-label="Goal">
          <button aria-pressed={goal === 'adv'} onClick={() => setCfg({ ...cfg, goal: 'adv' })} title="Finish in an advancing spot (top k of the pod)">Advance</button>
          <button aria-pressed={goal === 'win'} onClick={() => setCfg({ ...cfg, goal: 'win' })} title="Finish first in the pod">Win the pod</button>
        </div>
        <div className="seg" role="group" aria-label="Minimum chance">
          {[0.1, 0.25, 0.5].map((v) => <button key={v} aria-pressed={cfg.min === v} onClick={() => setCfg({ ...cfg, min: v })}>{Math.round(v * 100)}%+</button>)}
        </div>
        {formatsPresent.length > 1 && <div className="seg" role="group" aria-label="Site">
          <button aria-pressed={cfg.fmt === 'all'} onClick={() => setCfg({ ...cfg, fmt: 'all' })}>Both sites</button>
          {formatsPresent.map((f) => <button key={f} aria-pressed={cfg.fmt === f} onClick={() => setCfg({ ...cfg, fmt: f })}>{FORMATS[f].name}</button>)}
        </div>}
        <button type="button" className="linkbtn" onClick={refresh}>refresh now</button>
      </div>
      <div className="cap">
        Pods where your chance to {goalName} is above {Math.round(cfg.min * 100)}% (and not already decided). Each answer comes from simulating the games still to play{pending ? ' (working through your pods…)' : ''}: the conditions are the ones that most raise your chance, and only opponents who are themselves at least {Math.round(MIN_OPP * 100)}% to {goalName} are compared.
        {left.length ? <> <b>Games left:</b> {left.map((g) => `${g.away} @ ${g.home} (${etLabel(g.start).replace(' ET', '')})`).join(', ')}.</> : <> All games are final.</>}
        {' '}{status.running ? `Analysing pod ${Math.min((status.done || 0) + 1, status.total)} of ${status.total}…` : status.nextAt && status.nextAt > Date.now() ? `Updates as games progress (next refresh after ${new Date(status.nextAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}).` : ''}
      </div>
      {!shown.length && <div className="card">{items.length ? 'No pods on this site match.' : `None of your pods has a ${goalName} chance between ${Math.round(cfg.min * 100)}% and 99.5% right now. Pods above that are effectively decided, and pods below it are out of reach.`}</div>}
      {shown.map((it, idx) => <PodCard key={it.key} it={it} goal={goal} open={idx < 2} onOpen={() => { selectTeam(it.pod.key, it.team.id); goTo('overview'); }} />)}
    </div>
  );
}

// The lineup each team holds right now (banked points) and, for everyone still to finish, the score he has to reach before he adds anything
function buildBoard(res, a, me) {
  const idxs = [me, ...a.opps.map((o) => o.idx)];
  return idxs.map((j) => {
    const rows = (res.left[j] || []).map((l) => {
      const inf = res.info[j + '|' + l.id];
      return inf ? { ...l, ...inf, pBeat: a.beat ? a.beat[j + '|' + l.id] : null } : null;
    }).filter(Boolean);
    const lineup = bestBallLineup(res.rost[j] || [], res.sf).map((l) => ({ slot: l.slot, name: l.item ? l.item.name : null, pts: l.pts }));
    const opp = a.opps.find((o) => o.idx === j);
    return { j, mine: j === me, name: j === me ? 'You' : res.names[j], chance: opp ? opp.pGoal : null, banked: res.cur[j], rows, lineup };
  });
}
// "A, B, C vs 6.8 for your FLEX (Smith)": everyone still to finish, grouped by the lineup spot he is up against
function groupText(rows, mine) {
  const who = mine ? 'your' : 'their';
  const groups = new Map();
  rows.forEach((r) => {
    const key = (r.slot || '') + '|' + (r.replaces ? r.replaces.name : '');
    if (!groups.has(key)) groups.set(key, { r, names: [], top: 0 });
    const g = groups.get(key); g.names.push(r.name); g.top = Math.max(g.top, r.proj);
  });
  return [...groups.values()].sort((a, b) => b.top - a.top).map(({ r, names }) => (r.replaces
    ? `${names.join(', ')} vs ${r1(r.replaces.pts)} for ${who} ${r.slot} (${r.replaces.name})`
    : `${names.join(', ')} to fill ${who} empty ${r.slot || 'spot'}`)).join('; ');
}

function PodCard({ it, goal, open, onOpen }) {
  const res = it.res && !it.res.error ? it.res : null;
  const a = res ? res[goal] : null;
  const meIdx = it.j;
  const goalWord = goal === 'win' ? 'win' : it.pod.k === 1 ? 'win' : 'advance';
  const myLeft = res ? res.left[meIdx] : [];
  const leftOf = useMemo(() => { const m = {}; if (res) res.left.forEach((l, j) => { m[j] = l; }); return m; }, [res]);
  const projOf = (id) => { const l = myLeft.find((x) => x.id === id); return l ? l.proj : null; };
  const label = `${it.pod.contestShort} · pod ${it.pod.podNo}`;
  const board = useMemo(() => (res && res[goal] ? buildBoard(res, res[goal], meIdx) : []), [res, goal, meIdx]);
  return (
    <div className="card">
      <div className="controls" style={{ marginTop: 0 }}>
        <h3 style={{ margin: 0 }}><a href="#" onClick={(e) => { e.preventDefault(); onOpen(); }}>{label}</a></h3>
        <span className="pill">{it.fmt === 'dk' ? 'DK' : 'UD'}</span>
        <span className="tiny">{it.pod.size} teams, {it.pod.k === 1 ? 'winner' : `top ${it.pod.k}`} {it.pod.k === 1 ? '' : 'advance'}</span>
        <b style={{ marginLeft: 'auto' }}>{pct(it.goalProb, 0)} to {goalWord}</b>
        {res && !it.fresh ? <span className="pill flag">updating</span> : null}
      </div>
      {it.res && it.res.error ? <div className="muted">Couldn't analyse this pod.</div>
        : !a ? <div className="muted">Analysing…</div>
          : (
            <>
              <p style={{ margin: '8px 0 4px', fontWeight: 600 }}>{headline(a, goalWord)}</p>
              {board.map((b) => (
                <div key={b.j} className="tiny" style={{ margin: '2px 0' }}>
                  <b>{b.mine ? 'You' : b.name}</b>{b.chance !== null ? ` (${pct(b.chance, 0)})` : ''}: {b.rows.length ? groupText(b.rows, b.mine) : 'nothing left to play'}.
                </div>
              ))}
              <details open={open}>
                <summary className="tiny">Show the details</summary>
                <div className="tiny" style={{ marginTop: 8 }}><b>Where each lineup stands</b> <span style={{ color: 'var(--text-secondary)' }}>(banked points; for each player still to finish: the score he needs before he adds anything to that lineup, each measured on his own, and how often he gets there)</span></div>
                {board.map((b) => (
                  <div key={b.j} style={{ margin: '8px 0' }}>
                    <div className="tiny"><b>{b.mine ? 'Your team' : b.name}</b> · {num(b.banked)} banked{b.chance !== null ? ` · ${pct(b.chance, 0)} to ${goalWord}` : ''}</div>
                    <div className="tiny" style={{ color: 'var(--text-secondary)' }}>{b.lineup.map((l) => `${l.slot} ${l.name ? `${l.name} ` : ''}${r1(l.pts)}`).join(' · ')}</div>
                    {b.rows.length > 0 && (
                      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Still to finish</th><th className="num">Proj</th><th className="num">Has</th><th className="num">Must beat</th><th>Replaces</th><th className="num">Gets there</th></tr></thead>
                        <tbody>{b.rows.map((r) => (
                          <tr key={r.id}><td><b>{r.name}</b> <span className="tiny">{r.pos} {r.team}</span></td>
                            <td className="num">{num(r.proj)}</td><td className="num">{r.has > 0 ? num(r.has) : '–'}</td>
                            <td className="num">{r.bar < 0.05 ? 'any' : `${r1(r.bar)}+`}</td>
                            <td className="tiny">{r.replaces ? `${r.slot} · ${r.replaces.name} (${r1(r.replaces.pts)})` : `empty ${r.slot || 'spot'}`}</td>
                            <td className="num">{r.pBeat === null || r.pBeat === undefined ? '–' : pct(r.pBeat, 0)}</td></tr>))}</tbody></table></div>
                    )}
                  </div>
                ))}
                <p className="cap" style={{ marginTop: 6 }}>
                  You have <b>{num(a.me)}</b> banked and expect <b>{num(a.toCome)}</b> more. {goal === 'win' ? 'The best other team usually finishes' : `Finishing ${it.pod.k === 1 ? 'first' : `top ${it.pod.k}`} usually takes`} <b>{num(a.cut.med)}</b> (middle half {num(a.cut.lo, 0)}–{num(a.cut.hi, 0)}).
                  {a.score.x50 ? (a.score.x50.any ? ' You are at even odds or better already.' : <> It is a coin flip at a final score of <b>{num(a.score.x50.x)}</b> ({num(Math.max(0, a.score.x50.x - a.me))} more than banked){a.score.x80 ? <>, and 80% at <b>{num(a.score.x80.x)}</b> ({num(Math.max(0, a.score.x80.x - a.me))} more)</> : null}.</>) : ' No final score is reachable at even odds.'}
                </p>

                {a.path.length > 0 && (
                  <div className="tiny" style={{ marginBottom: 8 }}>
                    <b>Path</b>: {a.path.map((s, i) => (<span key={i}>{i ? ' → then ' : ''}{s.text} <span style={{ color: 'var(--text-secondary)' }}>({pct(s.p, 0)} to {goalWord}; happens {pct(s.pHit, 0)} of the time)</span></span>))}
                  </div>
                )}

                <div className="grid g2">
                  <div>
                    <div className="tiny"><b>Your players left</b> <span style={{ color: 'var(--text-secondary)' }}>(need = the score where your chance reaches {pct(a.target, 0)})</span></div>
                    {a.mine.length === 0 ? <div className="muted tiny">No single player of yours is a must: any one of them can have an ordinary game.</div> : (
                      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Player</th><th className="num">Proj</th><th className="num" title="The score where your chance reaches the target in the note below">Need</th><th className="num">Gets there</th><th className="num">If he does / not</th></tr></thead>
                        <tbody>{a.mine.map((x) => (
                          <tr key={x.id}><td><b>{x.name}</b> <span className="tiny">{x.pos} {x.team}</span></td>
                            <td className="num">{projOf(x.id) === null ? '–' : num(projOf(x.id))}</td>
                            <td className="num">{x.need === null ? <span className="tiny">can't alone</span> : `${r1(x.need)}+`}</td>
                            <td className="num">{x.need === null ? '–' : pct(x.pHit, 0)}</td>
                            <td className="num">{x.need === null ? '–' : `${pct(x.pAtNeed, 0)} / ${x.pBelow === null ? '–' : pct(x.pBelow, 0)}`}</td></tr>))}</tbody></table></div>
                    )}
                  </div>
                  <div>
                    <div className="tiny"><b>Root against</b> (players on opponents in the running)</div>
                    {a.against.length === 0 ? <div className="muted tiny">No opponent's player has to be held down for this to work.</div> : (
                      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Player</th><th>Team</th><th className="num">Held to</th><th className="num">Happens</th><th className="num">If so / not</th></tr></thead>
                        <tbody>{a.against.map((x) => (
                          <tr key={x.id}><td><b>{x.name}</b> <span className="tiny">{x.pos} {x.team}</span></td>
                            <td className="tiny">{x.owners.filter((o) => o !== meIdx).map((o) => res.names[o]).slice(0, 2).join(', ')}</td>
                            <td className="num">{x.need === null ? <span className="tiny">can't alone</span> : `${r1(x.need)} or less`}</td>
                            <td className="num">{x.need === null ? '–' : pct(x.pHit, 0)}</td>
                            <td className="num">{x.need === null ? '–' : `${pct(x.pAtNeed, 0)} / ${x.pBelow === null ? '–' : pct(x.pBelow, 0)}`}</td></tr>))}</tbody></table></div>
                    )}
                  </div>
                </div>

                <div className="tiny" style={{ marginTop: 10 }}><b>Opponents in the running</b> ({Math.round(MIN_OPP * 100)}%+ to {goalWord}) against your team</div>
                {a.opps.length === 0 ? <div className="muted tiny">No other team here is at {Math.round(MIN_OPP * 100)}% or better, so this comes down to your own score.</div> : (
                  <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Team</th><th className="num">Chance</th><th className="num" title="Their banked points minus yours: positive means they lead">Banked gap</th><th className="num" title="Expected points still to come: theirs vs. yours">To come (them / you)</th><th className="num">You finish ahead</th><th>Their players left</th></tr></thead>
                    <tbody>{a.opps.map((o) => (
                      <tr key={o.idx}><td><b>{o.name}</b></td><td className="num">{pct(o.pGoal, 0)}</td>
                        <td className="num" style={{ color: o.liveGap > 0 ? 'var(--neg-ink)' : 'var(--pos-ink)' }}>{signed(o.liveGap)}</td>
                        <td className="num">{num(o.toCome)} / {num(a.toCome)}</td><td className="num">{pct(1 - o.pAhead, 0)}</td>
                        <td className="tiny">{(leftOf[o.idx] || []).slice(0, 4).map((l) => `${l.name} (${num(l.proj)})`).join(', ') || 'none'}</td></tr>))}</tbody></table></div>
                )}
              </details>
            </>
          )}
    </div>
  );
}
