import { useEffect, useRef, useState } from 'react';
import { startSim } from '../sim/runner.js';
import { engineSettings } from './labData.js';
import { addUpload, fetchLastWeekStats, loadNearMiss, nearMissData, readLastWeekCsv, saveNearMiss } from './nearMiss.js';

// Uploads and this-week simulations for the Near misses tab. Sims only run while the tab is open; results are kept when you leave.
export function useNearMiss({ enabled, store, simSettings, simKey }) {
  const [state, setState] = useState(loadNearMiss);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [runs, setRuns] = useState({});          // fmt -> { sig, mean: { teamKey: projected final } }
  const [running, setRunning] = useState(false);
  const runsRef = useRef(runs); runsRef.current = runs;
  const first = useRef(true);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!saveNearMiss(state)) setError('Loaded, but it is too large to remember after a refresh.');
  }, [state]);

  const onFiles = async (files) => {
    setBusy(true); setError(null);
    const bad = [];
    try {
      const stats = await fetchLastWeekStats();
      const ups = [];
      for (const f of files) {
        try { ups.push(readLastWeekCsv(await f.text(), f.name, 'n' + Date.now().toString(36) + ups.length, stats, store)); } catch (e) { bad.push(e.message); }
      }
      if (ups.length) setState((s) => ups.reduce(addUpload, s));
    } catch (e) { bad.push(`Couldn't load last week's box scores (${e.message}).`); }
    if (bad.length) setError(bad.join(' '));
    setBusy(false);
  };
  const removeFile = (id) => setState((s) => ({ ...s, files: s.files.filter((f) => f.id !== id), teams: s.teams.filter((t) => t.fileId !== id) }));

  useEffect(() => {
    if (!enabled) return undefined;
    const todo = ['dk', 'ud'].map((fmt) => {
      const teams = state.teams.filter((t) => t.fmt === fmt);
      return { fmt, teams, sig: teams.map((t) => t.key).join('~') + '#' + simKey };
    }).filter((x) => x.teams.length && !(runsRef.current[x.fmt] && runsRef.current[x.fmt].sig === x.sig));
    if (!todo.length) { setRunning(false); return undefined; }
    let off = false;
    const jobs = [];
    setRunning(true);
    const t = setTimeout(() => {
      Promise.all(todo.map(({ fmt, teams, sig }) => {
        const job = startSim(nearMissData(teams, fmt, simSettings), engineSettings(fmt, simSettings, { n: simSettings.params.portN, light: true }));
        jobs.push(job);
        return job.promise.then((r) => {
          if (off) return;
          const mean = {}; teams.forEach((x, i) => { mean[x.key] = r.teams[i].mean; });
          setRuns((p) => ({ ...p, [fmt]: { sig, mean } }));
        });
      })).catch((e) => { if (!off) setError(`Simulation error: ${e.message}`); }).finally(() => { if (!off) setRunning(false); });
    }, 300);
    return () => { off = true; clearTimeout(t); jobs.forEach((j) => { j.promise.catch(() => {}); j.cancel(); }); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, state.teams, simKey]);

  return { state, busy, error, runs, running, onFiles, removeFile };
}
