import { useEffect, useMemo, useRef, useState } from 'react';
import { buildPodsData, engineSettings, getPlayer, playerView } from './labData.js';
import { bestBallPoints, crackBar } from './standings.js';
import { startSim } from '../sim/runner.js';
import { analyze } from '../sim/needs.js';

const POS = new Set(['QB', 'RB', 'WR', 'TE']);
const N_RUNS = 15000;            // per pod: plenty for conditional odds, and it keeps a pass over ~30 pods short
const THROTTLE_MS = 4 * 60000;   // while games are on, a fresh pass at most this often
const CLEAR = 0.995;             // above this the pod is effectively decided: nothing left to "need"

// team labels exactly as the simulator names them (same user twice in a pod gets "#1", "#2")
function teamNames(pod) {
  const seen = new Map();
  return pod.teams.map((t) => {
    const c = (seen.get(t.user) || 0) + 1; seen.set(t.user, c);
    return pod.teams.filter((x) => x.user === t.user).length > 1 ? `${t.user} #${c}` : t.user;
  });
}

// What each team has banked right now, and which of its players can still score
function podState(pod, fmt, simSettings) {
  const pins = (fmt === 'dk' ? simSettings.actual : simSettings.actualUD) || {};
  const lm = (simSettings.liveEntries && simSettings.liveEntries[fmt]) || {};
  const pinned = (id) => { const a = pins[id]; return a !== undefined && a !== null && a !== '' && !Number.isNaN(Number(a)); };
  const pts = (id) => (pinned(id) ? Number(pins[id]) : (lm[id] ? lm[id].off : 0));
  const sf = pod.lineup === 'sf';
  const cur = pod.teams.map((t) => bestBallPoints(t.players.map((id) => { const p = getPlayer(id); return { pos: p ? p.pos : '', pts: pts(id) }; }), sf));
  const left = pod.teams.map((t) => t.players.map((id) => {
    const v = playerView(id, fmt, simSettings);
    if (!v || !POS.has(v.pos) || pinned(id) || !(v.p > 0.02)) return null;
    return { id, name: v.name, pos: v.pos, team: v.team, proj: fmt === 'ud' ? v.meanUD : v.mean, p: v.p, has: pts(id) };
  }).filter(Boolean).sort((a, b) => b.proj - a.proj));
  // every rostered skill player with his banked points: the lineup each team has right now
  const rost = pod.teams.map((t) => t.players.map((id) => {
    const p = getPlayer(id);
    return p && POS.has(p.pos) ? { id, name: p.name, pos: p.pos, team: p.team, pts: pts(id) } : null;
  }).filter(Boolean));
  // what each player still to finish must score before he adds anything to his team's lineup (measured one at a time)
  const bars = {}, info = {};
  left.forEach((arr, j) => arr.forEach((l) => {
    const others = rost[j].filter((r) => r.id !== l.id);
    const c = crackBar(others, sf, l.pos);
    if (!c) return;
    (bars[j] = bars[j] || {})[l.id] = c.bar;
    info[j + '|' + l.id] = { bar: c.bar, slot: c.slot, replaces: c.replaces && c.replaces.pts > 0.05 ? { name: c.replaces.name, pts: c.replaces.pts } : null };   // a 0.0 in the slot is the same as an empty slot
  }));
  const bank = {};
  pod.teams.forEach((t) => t.players.forEach((id) => { if (pts(id) > 0) bank[id] = pts(id); }));
  return { cur, left, bank, rost, bars, info, sf };
}

// Runs the "what you need" analysis for every pod of yours that is still live (goal chance above cfg.min), one pod at a time.
// results[key] = { sig, at, adv, win, cur, left, names }, where key = podKey|teamId and sig ties it to the portfolio run it came from.
export function useNeeds({ enabled, cfg, podsByFmt, port, simSettings }) {
  const [results, setResults] = useState({});
  const [tick, setTick] = useState(0);
  const [status, setStatus] = useState({ running: false });
  const resRef = useRef(results);
  const busy = useRef(false);
  const lastPass = useRef(0);
  const timer = useRef(null);
  const forced = useRef(0);

  const targets = useMemo(() => {
    const out = [];
    ['dk', 'ud'].forEach((fmt) => {
      const r = port[fmt] && port[fmt].result;
      const pods = podsByFmt[fmt];
      if (!r || !pods.length || r.teams.length !== pods.reduce((s, p) => s + p.teams.length, 0)) return;
      let i = 0;
      pods.forEach((pod) => {
        const base = i;
        const trs = pod.teams.map(() => r.teams[i++]);
        pod.teams.forEach((t, j) => {
          if (!t.mine) return;
          const goalProb = cfg.goal === 'win' ? trs[j].pWin : trs[j].pAdv;
          if (goalProb > cfg.min && goalProb < CLEAR) out.push({ key: pod.key + '|' + t.id, fmt, pod, team: t, j, goalProb, probs: { adv: trs.map((x) => x.pAdv), win: trs.map((x) => x.pWin) }, sig: port[fmt].sig, base });
        });
      });
    });
    return out.sort((a, b) => b.goalProb - a.goalProb);
  }, [port, podsByFmt, cfg.goal, cfg.min]);

  useEffect(() => {
    if (!enabled || busy.current) return undefined;
    const stale = targets.filter((t) => { const r = resRef.current[t.key]; return !r || r.sig !== t.sig; });
    if (!stale.length) { setStatus((s) => (s.running ? { ...s, running: false } : s)); return undefined; }
    const firstTime = stale.some((t) => !resRef.current[t.key]);
    const wait = firstTime || forced.current ? 0 : Math.max(0, lastPass.current + THROTTLE_MS - Date.now());
    if (wait > 0) {                                           // refreshed recently: look again when the throttle is up
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setTick((x) => x + 1), wait + 50);
      setStatus((s) => ({ ...s, running: false, nextAt: Date.now() + wait }));
      return undefined;
    }
    const t = stale[0];
    busy.current = true;
    setStatus({ running: true, done: targets.length - stale.length, total: targets.length });
    const st = podState(t.pod, t.fmt, simSettings);
    const data = buildPodsData([t.pod], t.fmt, simSettings, { selected: t.team.id });
    const names = teamNames(t.pod);
    const job = startSim(data, engineSettings(t.fmt, simSettings, { n: N_RUNS, light: true, trace: true }), () => {});
    job.promise.then((res) => {
      if (!res.trace) throw new Error('no trace');
      const mk = (goal) => analyze(res.trace, goal, { cur: st.cur, names, oppP: t.probs[goal], bank: st.bank, bars: st.bars, nLeft: st.left[t.j].length });
      const adv = mk('adv');
      const out = { sig: t.sig, at: Date.now(), adv, win: t.pod.k === 1 ? adv : mk('win'), cur: st.cur, left: st.left, rost: st.rost, info: st.info, sf: st.sf, names };
      resRef.current = { ...resRef.current, [t.key]: out };
      setResults(resRef.current);
    }).catch(() => { resRef.current = { ...resRef.current, [t.key]: { sig: t.sig, at: Date.now(), error: true } }; setResults(resRef.current); })
      .finally(() => {
        busy.current = false;
        const left = targets.filter((x) => { const r = resRef.current[x.key]; return !r || r.sig !== x.sig; }).length;
        if (!left) { lastPass.current = Date.now(); forced.current = 0; }
        setTick((x) => x + 1);
      });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, targets, tick]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const refresh = () => { forced.current = 1; lastPass.current = 0; setTick((x) => x + 1); };
  const items = targets.map((t) => ({ ...t, res: resRef.current[t.key] && resRef.current[t.key].sig === t.sig ? resRef.current[t.key] : (resRef.current[t.key] || null), fresh: !!(resRef.current[t.key] && resRef.current[t.key].sig === t.sig) }));
  return { items, status, refresh, results };
}
