import React, { useEffect, useMemo, useRef, useState } from 'react';
import { startSim } from './sim/runner.js';
import { BIG_FIELD, DEFAULT_SETTINGS, isDefault, money, teamSlots } from './util.js';
import { parsePayouts } from './lab/payouts.js';
import { linkIds, combineSites } from './lab/link.js';
import { FORMATS, U, buildPodsData, engineSettings, getPlayer, withImport } from './lab/labData.js';
import { parseProjectionsCsv, loadProjImport, saveProjImport, impView } from './lab/projCsv.js';
import { checkForNewerData, ageHours, builtMs, STALE_HOURS } from './data/refresh.js';
import { runLiveCheck, nextCheckAt, loadLive, saveLive, emptyState, actualMaps, liveSummary } from './data/live.js';
import { fetchLive } from './data/liveGame.js';
import { flagMine, importCsvText } from './lab/importCsv.js';
import Portfolio from './components/Portfolio.jsx';
import PortfolioLeverage from './components/PortfolioLeverage.jsx';
import PlayerSearch from './components/PlayerSearch.jsx';
import LiveBoard from './components/LiveBoard.jsx';
import Needs from './components/Needs.jsx';
import { useNeeds } from './lab/useNeeds.js';
import NearMiss from './components/NearMiss.jsx';
import { useNearMiss } from './lab/useNearMiss.js';
import { DEFAULT_MISS } from './lab/nearMiss.js';
import { loadHistory, saveHistory, recordSnapshot, insertReading, emptyHistory } from './lab/history.js';
import { buildCheckpoints, covered } from './lab/checkpoints.js';
import { buildAxis } from './lab/timeAxis.js';
import ProjImport from './components/ProjImport.jsx';
import LiveCard from './components/LiveCard.jsx';
import Overview from './components/Overview.jsx';
import Leverage from './components/Leverage.jsx';
import Matrix from './components/Matrix.jsx';
import Slate from './components/Slate.jsx';
import Ownership from './components/Ownership.jsx';
import Editor from './components/Editor.jsx';
import About from './components/About.jsx';

const K = { store: 'bestball-portfolio-v2', res: 'bestball-portfolio-results-v3', pay: `bestball-payouts-w${U.meta.week}-v1`, settings: `bestball-pod-sim-w${U.meta.week}-v1`, sel: 'bestball-selection-v2', liveCfg: 'bestball-livegame-v1' };
const DEFAULT_LIVE_CFG = { on: true, every: 2, strength: 1 };
const load = (key, dflt) => { try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? dflt : v; } catch (e) { return dflt; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; } };

function loadSettings() {
  const s = load(K.settings, null);
  if (s && s.params) return { ...DEFAULT_SETTINGS, ...s, params: { ...DEFAULT_SETTINGS.params, ...s.params } };
  // first load in a new week: last week's per-player edits (Plays %, projections, scores) don't carry over,
  // but the simulation size / correlation / volatility settings do
  const old = load(`bestball-pod-sim-w${U.meta.week - 1}-v1`, null);
  if (old && old.params) return { ...DEFAULT_SETTINGS, params: { ...DEFAULT_SETTINGS.params, ...old.params } };
  return DEFAULT_SETTINGS;
}
// Big fields cost much more per simulated week, so they get fewer weeks (still at least 8,000).
const podSims = (size, n) => (size <= BIG_FIELD ? n : Math.min(n, Math.max(8000, Math.round(3.6e6 / size))));
const portSims = (pods, n) => { const teams = pods.reduce((s, p) => s + p.teams.length, 0); return Math.min(n, Math.max(8000, Math.round(2e7 / Math.max(1, teams)))); };
function hash(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

const POD_TABS = new Set(['pod']);
const HIDDEN_TABS = new Set(['needs']);   // built but not shown; remove a key here to bring its tab back
const TABS = [['portfolio', 'Portfolio'], ['board', 'Live board'], ['needs', 'What you need'], ['pleverage', 'Portfolio leverage'], ['search', 'Find by player'], ['nearmiss', 'Near misses'], ['pod', 'Contest overview'], ['inputs', 'Inputs'], ['about', 'Method']].filter(([k]) => !HIDDEN_TABS.has(k));
const SUBS = [['overview', 'Overview & roster'], ['leverage', 'Leverage'], ['h2h', 'Head-to-head'], ['slate', 'Slate'], ['ownership', 'Ownership']];

// ---------------------------------------------------------------- URL routing (hash based, so it works from a file and on GitHub Pages)
//   #/portfolio   #/pleverage   #/search   #/nearmiss   #/inputs   #/about   #/pod/<overview|leverage|h2h|slate>/<podKey>/<teamId>
const BASE_TITLE = typeof document !== 'undefined' ? document.title : '';
const TAB_KEYS = new Set(TABS.map(([k]) => k));
const SUB_KEYS = new Set(SUBS.map(([k]) => k));
const unesc = (x) => { try { return decodeURIComponent(x); } catch (e) { return x; } };
function parseRoute(h) {
  const parts = String(h || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(unesc);
  const tab = TAB_KEYS.has(parts[0]) ? parts[0] : 'portfolio';
  if (tab !== 'pod') return { tab, sub: 'overview', podKey: null, teamId: null };
  return { tab, sub: SUB_KEYS.has(parts[1]) ? parts[1] : 'overview', podKey: parts[2] || null, teamId: parts[3] || null };
}
function routeHash(tab, sub, podKey, teamId) {
  if (tab !== 'pod') return '#/' + tab;
  return '#/pod/' + sub + (podKey && teamId ? '/' + encodeURIComponent(podKey) + '/' + encodeURIComponent(teamId) : '');
}
const routeTitle = (tab, sub) => {
  const label = tab === 'pod' ? (SUBS.find(([k]) => k === sub) || [])[1] && 'Contest · ' + SUBS.find(([k]) => k === sub)[1] : (TABS.find(([k]) => k === tab) || [])[1];
  return label ? label + ' · ' + BASE_TITLE : BASE_TITLE;
};

function DataStamp({ dataMsg, onRefresh }) {
  const when = new Date(builtMs()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const age = ageHours();
  const stale = age > STALE_HOURS;
  return (
    <span title="Projections, player statuses and lines are re-fetched on a schedule; the page checks for newer data when it loads.">
      projections updated {when}{stale ? <> <span className="pill flag">{age < 48 ? `${Math.round(age)}h old` : `${Math.round(age / 24)}d old`}</span></> : null}
      {' · '}<button type="button" className="linkbtn" onClick={onRefresh}>check for update</button>
      {dataMsg ? <> · {dataMsg}</> : null}
    </span>
  );
}

function LiveStamp({ live, msg, onCheck, snap, cfg }) {
  const sum = liveSummary(live);
  const inPlay = cfg.on && snap ? snap.inPlay : 0;
  const nxt = nextCheckAt(live || emptyState(U.meta.season, U.meta.week));
  const fmtT = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <div className="sub" title="Once a kickoff window should be over, the page checks whether its games are final and locks in every player's actual score. Final scores you type on the Inputs tab take priority.">
      {sum.total ? <>final scores locked: <b>{sum.final}</b> of {sum.total} games</> : 'final scores: not checked yet'}
      {nxt !== null && nxt > Date.now() ? <> · next check ~{fmtT(nxt)}</> : null}
      {nxt === null && sum.total ? <> · all games final</> : null}
      {' · '}<button type="button" className="linkbtn" onClick={onCheck}>check now</button>
      {msg ? <> · {msg}</> : null}
      {inPlay > 0 ? <> · <span className="pill flag">LIVE</span> {inPlay} game{inPlay === 1 ? '' : 's'} in progress, projections updated {new Date(snap.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (every {cfg.every} min)</> : null}
    </div>
  );
}

export default function App() {
  const [route0] = useState(() => parseRoute(window.location.hash));   // where the page was opened (deep link / refresh)
  const [tab, setTabRaw] = useState(route0.tab);
  const [sub, setSub] = useState(route0.sub);
  // 'overview' / 'leverage' / 'h2h' / 'slate' are subtabs of the Pod overview tab
  const setTab = (k) => { if (SUBS.some(([s]) => s === k)) { setSub(k); setTabRaw('pod'); } else setTabRaw(k); };
  const [settings, setSettings] = useState(loadSettings);
  const [store, setStore] = useState(() => load(K.store, { files: [], pods: [] }));
  const [sel, setSel] = useState(() => {
    const saved = load(K.sel, { podKey: null, teamId: null, fmt: 'dk' });
    return route0.podKey && route0.teamId ? { podKey: route0.podKey, teamId: route0.teamId, fmt: route0.podKey.split(':')[0] === 'ud' ? 'ud' : 'dk' } : saved;
  });
  const [payEdits, setPayEdits] = useState(() => load(K.pay, {}));   // payouts typed in by hand, { 'dk|contest name': '1=5000; ...' }
  const [port, setPort] = useState(() => load(K.res, {}));
  const [portStatus, setPortStatus] = useState({});
  const [podRun, setPodRun] = useState(null);
  const [baseRun, setBaseRun] = useState(null);
  const [podProgress, setPodProgress] = useState(0);
  const [error, setError] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [uploadNote, setUploadNote] = useState('');
  const [storageWarn, setStorageWarn] = useState(false);
  const [dataVer, setDataVer] = useState(0);        // bumps whenever newer projection data is swapped in
  const [dataMsg, setDataMsg] = useState('');
  const [live, setLive] = useState(() => { const s = loadLive(); return s && s.week === U.meta.week ? s : null; }); // locked final scores
  const [liveMsg, setLiveMsg] = useState('');
  const [projImport, setProjImport] = useState(loadProjImport);   // your own projections CSV (browser-only)
  const [projError, setProjError] = useState(null);
  const [projBusy, setProjBusy] = useState(false);
  const liveRef = useRef(live); liveRef.current = live;
  const [liveCfg, setLiveCfg] = useState(() => ({ ...DEFAULT_LIVE_CFG, ...load(K.liveCfg, {}) }));   // in-game projections: on/off, poll interval, game-script strength
  const [liveGame, setLiveGame] = useState(null);   // latest in-game snapshot (clock, score, points so far)
  const [liveGameMsg, setLiveGameMsg] = useState('');
  const liveGameRef = useRef(null);
  const [hist, setHist] = useState(() => loadHistory(U.meta.season, U.meta.week));   // every team's advance odds over the week
  const histRef = useRef(hist);
  const [cpTick, setCpTick] = useState(0);
  const [needsCfg, setNeedsCfg] = useState({ goal: 'adv', min: 0.25, fmt: 'all', preview: false });   // What you need
  const [search, setSearch] = useState({ picked: [], mode: 'all', scope: 'mine', fmtF: 'all', sort: { key: 'ev', dir: -1 } });   // Find by player
  const [missUi, setMissUi] = useState({ maxMiss: String(DEFAULT_MISS), fmt: 'dk', sort: { key: 'proj', dir: -1 } });   // Near misses
  const pollNow = useRef(null);
  const liveFail = useRef(0);
  const portJobs = useRef({});
  const portRef = useRef(port);
  portRef.current = port;
  const podJob = useRef(null);
  const baseJob = useRef(null);

  // ------------------------------------------------------------------ persistence
  useEffect(() => { setStorageWarn(!save(K.store, store)); }, [store]);
  useEffect(() => { save(K.settings, settings); }, [settings]);
  useEffect(() => { save(K.sel, sel); }, [sel]);
  useEffect(() => { save(K.pay, payEdits); }, [payEdits]);
  useEffect(() => { save(K.liveCfg, liveCfg); }, [liveCfg]);
  useEffect(() => { save(K.res, port); }, [port]);

  // ------------------------------------------------------------------ keep projections / injury odds fresh
  const refreshData = async (force) => {
    setDataMsg('checking for newer data…');
    const r = await checkForNewerData({ force });
    if (r.status === 'updated') { setDataVer((v) => v + 1); setDataMsg('updated just now'); }
    else if (r.status === 'current') setDataMsg('already the latest published');
    else if (r.status === 'failed') setDataMsg('could not check for updates');
    else if (r.status === 'unavailable') setDataMsg(force ? 'updates only work on the hosted site' : '');
    else setDataMsg('');
  };
  useEffect(() => {
    refreshData(false);
    const onVisible = () => { if (document.visibilityState === 'visible') refreshData(false); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------------ lock in final scores
  // Games are only read once they should be over: ~4h after a kickoff group's last kickoff, then every 10 min
  // until final, plus one re-pull 30 min after the whistle. Everything else is just a timer.
  const runLive = async (force) => {
    setLiveMsg('checking games…');
    try {
      const r = await runLiveCheck(liveRef.current, { force });
      liveFail.current = 0;
      if (r.status === 'otherweek') { setLiveMsg(force ? 'ESPN is showing a different week' : ''); return; }
      liveRef.current = r.state; setLive(r.state); saveLive(r.state);
      const wait = r.waiting ? `${r.waiting} final game${r.waiting === 1 ? '' : 's'} waiting on stats, rechecking` : '';
      setLiveMsg(r.status === 'pulled' ? ['final scores updated', wait].filter(Boolean).join(' · ') : r.status === 'waiting' ? wait : (force ? 'no new final games' : ''));
    } catch (e) { liveFail.current = Date.now(); setLiveMsg('score check failed, will retry'); }
  };
  useEffect(() => {
    const due = () => {
      const t = nextCheckAt(liveRef.current || emptyState(U.meta.season, U.meta.week));
      return t === null ? null : Math.max(t, liveFail.current ? liveFail.current + 5 * 60000 : 0);
    };
    let timer = null;
    const arm = () => {
      clearTimeout(timer);
      const t = due();
      if (t === null) return;
      timer = setTimeout(async () => { await runLive(false); arm(); }, Math.min(Math.max(t - Date.now(), 2000), 6 * 3600000));
    };
    const onVisible = () => { if (document.visibilityState === 'visible') { const t = due(); if (t !== null && t <= Date.now()) runLive(false).then(arm); else arm(); } };
    arm();
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataVer]);
  // ------------------------------------------------------------------ in-game projections
  // While any game is in progress, re-read the clock, score and stats every few minutes and re-simulate only what is left of
  // each game. Between games it just waits for the next kickoff; when a game ends it triggers the final-score lock.
  useEffect(() => {
    if (!liveCfg.on) { liveGameRef.current = null; setLiveGame(null); setLiveGameMsg(''); return undefined; }
    let cancelled = false, timer = null;
    const poll = async () => {
      let delay = 2 * 60000;
      try {
        const prev = liveGameRef.current;
        const snap = await fetchLive({ strength: liveCfg.strength });
        if (cancelled) return;
        liveGameRef.current = snap; setLiveGame(snap); setLiveGameMsg('');
        if (prev && prev.inPlay > snap.inPlay) runLive(false);                  // a game just ended: lock its final score now
        // in progress: every N minutes. Past kickoff but ESPN has not flipped it yet: look again in a minute.
        // Otherwise sleep until ~5 minutes before the next kickoff (re-syncing at least hourly in case the computer slept); no game left: stop.
        // Between games only ESPN's scoreboard is ever read; the stats endpoint is only touched while a game is in progress or just ended.
        if (snap.inPlay > 0) delay = liveCfg.every * 60000;
        else if (snap.overdue) delay = 60000;
        else if (snap.nextStart) delay = Math.min(3600000, Math.max(60000, snap.nextStart - Date.now() - 5 * 60000));
        else delay = 0;
      } catch (e) { if (cancelled) return; setLiveGameMsg('in-game update failed, will retry'); }
      if (!cancelled && delay > 0) timer = setTimeout(poll, delay);
    };
    pollNow.current = () => { clearTimeout(timer); poll(); };
    poll();
    const onVisible = () => { if (document.visibilityState === 'visible' && (!liveGameRef.current || Date.now() - liveGameRef.current.at > 60000)) pollNow.current(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCfg.on, liveCfg.every, liveCfg.strength, dataVer]);
  const liveEntries = liveCfg.on && liveGame ? liveGame.entries : null;
  const liveSig = useMemo(() => (liveEntries ? hash(JSON.stringify(liveEntries)) : ''), [liveEntries]);
  const liveGames = useMemo(() => (live && live.week === U.meta.week ? Object.values(live.games || {}) : []), [live, dataVer]);
  const liveMaps = useMemo(() => actualMaps(live), [live, dataVer]);
  // what the simulator sees: auto-locked final scores, with your own typed-in scores taking priority (DraftKings)
  const simSettings = useMemo(() => ({ ...settings, actual: { ...liveMaps.dk, ...settings.actual }, actualUD: { ...liveMaps.ud, ...settings.actualUD }, projImport: impView(projImport), liveEntries }), [settings, liveMaps, projImport, liveEntries]);
  const onProjFile = async (file) => {
    setProjBusy(true); setProjError(null);
    try {
      const parsed = parseProjectionsCsv(await file.text(), file.name);
      if (!parsed.counts.players) throw new Error('No players with a projection above 0 were found in that file.');
      setProjImport(parsed); if (!saveProjImport(parsed)) setProjError('Loaded, but it is too large to remember after a refresh.');
    } catch (e) { setProjError(e.message); }
    setProjBusy(false);
  };
  const clearProj = () => { setProjImport(null); saveProjImport(null); setProjError(null); };

  // ------------------------------------------------------------------ uploads
  const onFiles = async (files) => {
    setUploading(true); setUploadError(null); setUploadNote('');
    try {
      let next = { files: [...store.files], pods: [...store.pods] };
      for (const f of files) {
        const text = await f.text();
        const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const out = importCsvText(text, f.name, id);
        const keys = new Set(out.pods.map((p) => p.key));
        next.pods = next.pods.filter((p) => !keys.has(p.key)).concat(out.pods);
        next.files.push({ id, name: f.name, format: out.format, at: Date.now(), week: U.meta.week, username: out.username, candidates: out.candidates, inAll: out.inAll, rowCount: out.rowCount,
          unmatched: out.report.unmatched, fuzzy: out.report.fuzzy, warnings: out.warnings });
        next.files = next.files.filter((x) => next.pods.some((p) => p.fileId === x.id));
      }
      // uploading this week's pods replaces last week's: drop files from earlier weeks (and their pods)
      const old = next.files.filter((x) => x.week !== U.meta.week);
      if (old.length) {
        const gone = new Set(old.map((x) => x.id));
        next.files = next.files.filter((x) => !gone.has(x.id));
        next.pods = next.pods.filter((p) => !gone.has(p.fileId));
        setUploadNote(`Replaced ${old.map((x) => x.name).join(', ')} (uploaded for an earlier week).`);
      }
      setStore(next);
      const first = next.pods.flatMap((p) => p.teams.filter((t) => t.mine).map((t) => ({ pod: p, team: t })))[0];
      if (first && !next.pods.some((p) => p.key === sel.podKey)) setSel({ podKey: first.pod.key, teamId: first.team.id, fmt: first.pod.format });
    } catch (e) { setUploadError(e.message); }
    setUploading(false);
  };
  const removeFile = (id) => setStore((s) => ({ files: s.files.filter((f) => f.id !== id), pods: s.pods.filter((p) => p.fileId !== id) }));
  const setUsername = (id, user) => setStore((s) => ({
    files: s.files.map((f) => (f.id === id ? { ...f, username: user } : f)),
    pods: s.pods.map((p) => (p.fileId === id ? flagMine([p], user)[0] : p)),
  }));

  // ------------------------------------------------------------------ derived structure
  // every contest with its payouts as dollars by place: typed in by hand if you did, otherwise from the file ([] = none known)
  const pods = useMemo(() => store.pods.map((p) => {
    const payKey = p.format + '|' + p.contest, mine = parsePayouts(payEdits[payKey]).pays;
    return { ...p, payKey, payEdited: !!mine, payouts: mine || parsePayouts(p.payouts).pays || [] };
  }), [store.pods, payEdits]);
  const podsByFmt = useMemo(() => ({ dk: pods.filter((p) => p.format === 'dk'), ud: pods.filter((p) => p.format === 'ud') }), [pods]);
  const formatsPresent = useMemo(() => ['dk', 'ud'].filter((f) => podsByFmt[f].length), [podsByFmt]);
  const files = useMemo(() => store.files.map((f) => {
    const ps = store.pods.filter((p) => p.fileId === f.id);
    return { ...f, podCount: ps.length, teamCount: ps.reduce((s, p) => s + p.teams.length, 0), mineCount: ps.reduce((s, p) => s + p.teams.filter((t) => t.mine).length, 0) };
  }), [store]);
  const myTeams = useMemo(() => pods.flatMap((pod) => { const mine = pod.teams.filter((t) => t.mine); return mine.map((t, i) => ({ pod, team: t, format: pod.format, nth: i + 1, of: mine.length })); }), [pods]);
  const selEntry = myTeams.find((x) => x.pod.key === sel.podKey && x.team.id === sel.teamId) || myTeams.find((x) => x.format === sel.fmt) || myTeams[0] || null;
  const fmtView = selEntry ? selEntry.format : (formatsPresent[0] || 'dk');
  const selectTeam = (podKey, teamId) => { const e = myTeams.find((x) => x.pod.key === podKey && x.team.id === teamId); if (e) setSel({ podKey, teamId, fmt: e.format }); };
  const setFmt = (f) => { const e = myTeams.find((x) => x.format === f); if (e) setSel({ podKey: e.pod.key, teamId: e.team.id, fmt: f }); };

  // Browser history: every tab / subtab / team change is its own history entry, so back, forward and refresh work.
  const myTeamsRef = useRef(myTeams); myTeamsRef.current = myTeams;
  const lastHash = useRef(null);        // the URL this effect last saw or wrote: if the address bar differs, back/forward moved it
  const wantHash = routeHash(tab, sub, selEntry && selEntry.pod.key, selEntry && selEntry.team.id);
  useEffect(() => {
    const here = window.location.hash || '#/portfolio';
    document.title = routeTitle(tab, sub);
    if (here === wantHash) { lastHash.current = here; return; }
    // first sync, or the address bar moved under us (back/forward landed on a URL we then corrected): replace, don't add an entry
    if (lastHash.current === null || here !== lastHash.current) window.history.replaceState(null, '', wantHash);
    else { window.history.pushState(null, '', wantHash); window.scrollTo(0, 0); }
    lastHash.current = wantHash;
  }, [wantHash]);                       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onNav = () => {
      const r = parseRoute(window.location.hash);
      setTabRaw(r.tab); setSub(r.sub);
      if (r.tab === 'pod' && r.podKey && r.teamId) {
        const e = myTeamsRef.current.find((x) => x.pod.key === r.podKey && x.team.id === r.teamId);
        if (e) setSel({ podKey: r.podKey, teamId: r.teamId, fmt: e.format });
      }
    };
    window.addEventListener('popstate', onNav);
    return () => window.removeEventListener('popstate', onNav);   // popstate also fires when the hash is edited by hand
  }, []);

  // ------------------------------------------------------------------ portfolio runs (all pods of a format, light mode)
  // With contests on both sites, the two runs share their simulated weeks (lab/link.js) and port.both holds your combined payout.
  const link = useMemo(() => linkIds(podsByFmt), [podsByFmt]);
  const linkTag = useMemo(() => (link ? hash(link.join()) : ''), [link]);
  const samples = useRef({});   // each site's week-by-week payouts, { sig, res }; memory only (too big to save)
  const sigFor = (fmt) => {
    const pods = podsByFmt[fmt];
    const body = pods.map((p) => p.key + p.k + p.lineup + p.payouts.join() + p.teams.map((t) => t.id + (t.mine ? '*' : '') + t.players.join('.')).join('|')).join('~');
    const p = settings.params;
    return hash([body, JSON.stringify(settings.pPlay), JSON.stringify(fmt === 'dk' ? settings.mean : [settings.mean, settings.meanUD]), JSON.stringify(fmt === 'dk' ? simSettings.actual : simSettings.actualUD), p.portN, p.corrScale, p.volScale, U.meta.builtAt || U.meta.built, projImport ? projImport.at : 0, liveSig, linkTag, 'e8'].join('#'));
  };
  const settingsKey = JSON.stringify([settings.pPlay, settings.mean, settings.meanUD, simSettings.actual, simSettings.actualUD, settings.params.portN, settings.params.corrScale, settings.params.volScale, projImport ? projImport.at : 0, liveSig]);
  useEffect(() => {
    const timers = [];
    const sigs = { dk: sigFor('dk'), ud: sigFor('ud') }, bothSig = sigs.dk + '|' + sigs.ud, kept = portRef.current;
    if (!link && kept.both) setPort((p) => { const q = { ...p }; delete q.both; return q; });
    const linkStale = link && !(kept.both && kept.both.sig === bothSig);
    ['dk', 'ud'].forEach((fmt) => {
      const pods = podsByFmt[fmt];
      if (!pods.length) { if (portRef.current[fmt]) setPort((p) => { const q = { ...p }; delete q[fmt]; return q; }); return; }
      const sig = sigs[fmt], other = fmt === 'dk' ? 'ud' : 'dk';
      const haveSamples = samples.current[fmt] && samples.current[fmt].sig === sig;
      if (kept[fmt] && kept[fmt].sig === sig && !(linkStale && !haveSamples)) return;
      timers.push(setTimeout(() => {
        if (portJobs.current[fmt]) portJobs.current[fmt].cancel();
        setPortStatus((s) => ({ ...s, [fmt]: { running: true, progress: 0.001 } }));
        const data = buildPodsData(pods, fmt, simSettings, { groupByContest: true, link });
        const stamp = { rec: liveSig, fin: Object.keys(liveMaps.dk).length, ip: liveGame ? liveGame.inPlay : 0 };   // the live state these odds were computed from
        const job = startSim(data, engineSettings(fmt, simSettings, { n: portSims(pods, settings.params.portN), light: true, samples: !!link }), (pr) => setPortStatus((s) => ({ ...s, [fmt]: { running: true, progress: pr } })));
        portJobs.current[fmt] = job;
        job.promise.then((full) => {
          if (portJobs.current[fmt] !== job) return;
          const { samples: weeks, ...result } = full;
          samples.current[fmt] = weeks ? { sig, res: { samples: weeks, portfolio: result.portfolio } } : null;
          const o = samples.current[other];
          const both = link && o && o.sig === sigs[other] ? { sig: bothSig, res: combineSites(samples.current.dk.res, samples.current.ud.res) } : null;
          setPort((p) => ({ ...p, [fmt]: { sig, result, labels: data.groups, at: Date.now(), ...stamp }, ...(both ? { both } : {}) }));
          setPortStatus((s) => ({ ...s, [fmt]: { running: false, progress: 1 } }));
        }).catch((e) => { if (portJobs.current[fmt] === job && e.message !== 'cancelled') { setError(e.message); setPortStatus((s) => ({ ...s, [fmt]: { running: false, progress: 0 } })); } });
      }, 500));
    });
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [podsByFmt, settingsKey, dataVer]);
  useEffect(() => () => { Object.values(portJobs.current).forEach((j) => j && j.cancel()); }, []);

  // ------------------------------------------------------------------ odds history (chart + live board "change" column)
  const seenAt = useRef({ dk: port.dk && port.dk.at, ud: port.ud && port.ud.at });   // results restored from storage are not new readings
  useEffect(() => {
    let h = histRef.current, changed = false;
    ['dk', 'ud'].forEach((fmt) => {
      const p = port[fmt];
      if (!p || !p.result || !p.at || p.at === seenAt.current[fmt]) return;
      seenAt.current[fmt] = p.at;
      const keys = [], probs = [];
      let i = 0;
      podsByFmt[fmt].forEach((pod) => pod.teams.forEach((t) => { const tr = p.result.teams[i++]; if (tr) { keys.push(pod.key + '|' + t.id); probs.push(tr.ev); } }));
      if (keys.length !== p.result.teams.length) return;   // pods changed since this run started
      const h2 = recordSnapshot(h, fmt, keys, probs, { t: p.at, rec: p.rec, fin: p.fin || 0, ip: p.ip || 0 });
      if (h2 !== h) { h = h2; changed = true; }
    });
    if (changed) { histRef.current = h; setHist(h); const kept = saveHistory(h); if (kept && kept !== h) { histRef.current = kept; setHist(kept); } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port]);
  // "What you need" unlocks when only two games are left (or on request, as a preview)
  const gsum = liveSummary(live);
  const needsUnlocked = gsum.total > 0 && gsum.total - gsum.final <= 2;
  const needsActive = needsUnlocked || needsCfg.preview;
  const needs = useNeeds({ enabled: tab === 'needs' && needsActive, cfg: needsCfg, podsByFmt, port, simSettings });
  const nearMiss = useNearMiss({ enabled: tab === 'nearmiss', store, simSettings, simKey: settingsKey + '#' + dataVer });
  // the game-time axis: windows built from the kickoff times in the saved schedule
  const gameStarts = useMemo(() => Object.values((live && live.games) || {}).map((g) => g.start).filter(Boolean), [live]);
  const axis = useMemo(() => buildAxis(gameStarts), [gameStarts.join(',')]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Readings nobody was around to take: just before the first kickoff, and the end of each set of games. Whichever of those the history
  // lacks gets re-simulated with exactly the scores that were final at that moment (nothing in progress) and filed at that time.
  const cps = useMemo(() => buildCheckpoints(live, U.players), [live]);
  const cpTried = useRef({});
  const cpBusy = useRef(false);
  useEffect(() => {
    if (!axis || cpBusy.current || Date.now() < axis.first) return;
    for (const fmt of ['dk', 'ud']) {
      const pods = podsByFmt[fmt], p = port[fmt];
      if (!pods.length || !p || !p.result || p.result.teams.length !== pods.reduce((s, x) => s + x.teams.length, 0)) continue;   // pods not settled yet
      const tag = pods.map((x) => x.key + x.teams.length).join('|');
      const cp = cps.find((c) => !covered(histRef.current[fmt].snaps, c, axis.first) && cpTried.current[fmt + c.rec] !== tag);
      if (!cp) continue;
      cpTried.current[fmt + cp.rec] = tag;
      cpBusy.current = true;
      const bset = { ...settings, actual: fmt === 'dk' ? cp.pins.dk : {}, actualUD: fmt === 'ud' ? cp.pins.ud : {}, projImport: impView(projImport), liveEntries: null };
      const data = buildPodsData(pods, fmt, bset, { groupByContest: true, link });
      startSim(data, engineSettings(fmt, bset, { n: portSims(pods, settings.params.portN), light: true }), () => {}).promise.then((result) => {
        const keys = [], probs = [];
        let i = 0;
        pods.forEach((pod) => pod.teams.forEach((t) => { const tr = result.teams[i++]; if (tr) { keys.push(pod.key + '|' + t.id); probs.push(tr.ev); } }));
        const h2 = insertReading(histRef.current, fmt, keys, probs, { t: cp.t, rec: cp.rec, fin: cp.fin, ip: 0 });
        if (h2 !== histRef.current) { histRef.current = h2; setHist(h2); const kept = saveHistory(h2); if (kept && kept !== h2) { histRef.current = kept; setHist(kept); } }
      }).catch(() => { cpTried.current[fmt + cp.rec] = null; }).finally(() => { cpBusy.current = false; setCpTick((x) => x + 1); });
      return;                                  // one at a time; the effect runs again when this one lands
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axis, port, cps, cpTick]);
  const setPayouts = (key, text) => { setPayEdits((o) => { const q = { ...o }; if (text === null) delete q[key]; else q[key] = text; return q; });
    // readings taken with the old payouts no longer compare: start over
    const e = emptyHistory(U.meta.season, U.meta.week); histRef.current = e; setHist(e); saveHistory(e); cpTried.current = {}; setPort({}); };
  const clearHistory = () => { const e = emptyHistory(U.meta.season, U.meta.week); histRef.current = e; setHist(e); saveHistory(e); seenAt.current = { dk: null, ud: null }; cpTried.current = {}; setPort((p) => ({ ...p })); };

  // ------------------------------------------------------------------ single-pod run for the selected team
  const selKey = selEntry ? selEntry.pod.key + '|' + selEntry.team.id : null;
  const podData = useMemo(() => (selEntry ? buildPodsData([selEntry.pod], selEntry.format, simSettings, { selected: selEntry.team.id }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selKey, JSON.stringify(settings.pPlay), pods, dataVer, projImport, liveSig]);
  const viewData = useMemo(() => (podData ? { ...podData, teams: podData.pods[0].teams } : null), [podData]);
  const slots = useMemo(() => (viewData ? teamSlots(viewData.teams) : {}), [viewData]);
  const modified = !isDefault(settings) || !!impView(projImport);   // an uploaded projections file counts as a change vs. the built-in data

  useEffect(() => { setPodRun(null); setBaseRun(null); }, [selKey]);
  useEffect(() => {
    if (!podData) return undefined;
    const t = setTimeout(() => {
      if (podJob.current) podJob.current.cancel();
      setPodProgress(0.001); setError(null);
      const j = startSim(podData, engineSettings(selEntry.format, simSettings, { n: podSims(selEntry.pod.size, settings.params.n) }), setPodProgress);
      podJob.current = j;
      j.promise.then((r) => { if (podJob.current === j) { setPodRun({ key: selKey, result: r }); setPodProgress(1); } })
        .catch((e) => { if (podJob.current === j && e.message !== 'cancelled') { setError(e.message); setPodProgress(0); } });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [podData, settingsKey, settings.params.n]);
  // baseline (default settings) for the "change vs. baseline" arrows, only when inputs were edited
  useEffect(() => {
    if (!podData || !modified || !podRun) { return undefined; }
    const t = setTimeout(() => {
      if (baseJob.current) baseJob.current.cancel();
      const j = startSim(buildPodsData([selEntry.pod], selEntry.format, DEFAULT_SETTINGS, { selected: selEntry.team.id }), engineSettings(selEntry.format, { ...DEFAULT_SETTINGS }, { n: podSims(selEntry.pod.size, 30000) }));
      baseJob.current = j;
      j.promise.then((r) => { if (baseJob.current === j) setBaseRun({ key: selKey, result: r }); }).catch(() => {});
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, modified, !!podRun]);
  useEffect(() => () => { if (podJob.current) podJob.current.cancel(); if (baseJob.current) baseJob.current.cancel(); }, []);

  const result = podRun && podRun.key === selKey ? podRun.result : null;
  const baseline = modified && baseRun && baseRun.key === selKey ? baseRun.result : null;
  const podRunning = podProgress > 0 && podProgress < 1;

  // ------------------------------------------------------------------ inputs tab player list
  const exposure = useMemo(() => {
    const m = new Map();
    store.pods.forEach((p) => p.teams.forEach((t) => { if (!t.mine) return; t.players.forEach((id) => { const e = m.get(id) || { dk: 0, ud: 0 }; e[p.format]++; m.set(id, e); }); }));
    return m;
  }, [store.pods]);
  const inputPlayers = useMemo(() => {
    const imp = impView(projImport);
    const out = U.players.map((q) => { const p = withImport(q, 'dk', imp); return { id: p.id, name: p.name, pos: p.pos, team: p.team, pDefault: p.p, mean: p.mean, meanUD: p.meanUD, pNote: p.pNote || '', custom: false, exposure: exposure.get(p.id) || { dk: 0, ud: 0 } }; });
    exposure.forEach((e, id) => { if (id.startsWith('x:')) { const p = getPlayer(id); out.push({ id, name: p.name, pos: p.pos, team: '', pDefault: 0, mean: 0, meanUD: 0, pNote: p.pNote, custom: true, exposure: e }); } });
    return out;
  }, [exposure, dataVer, projImport]);

  // ------------------------------------------------------------------ picker
  const evMap = useMemo(() => {
    const m = new Map();
    ['dk', 'ud'].forEach((fmt) => {
      const r = port[fmt] && port[fmt].result;
      if (!r) return;
      let i = 0;
      podsByFmt[fmt].forEach((p) => p.teams.forEach((t) => { const tr = r.teams[i++]; if (tr && tr.name !== undefined) m.set(p.key + '|' + t.id, { ev: tr.ev, med: tr.medPay, base: tr.evBase }); }));
    });
    return m;
  }, [port, podsByFmt]);
  const groupedOptions = useMemo(() => {
    const g = new Map();
    myTeams.filter((x) => x.format === fmtView).forEach((x) => { const k = x.pod.contestShort; if (!g.has(k)) g.set(k, []); g.get(k).push(x); });
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [myTeams, fmtView]);

  const running = Object.values(portStatus).some((s) => s && s.running);
  const nMine = myTeams.length;
  const needsData = !selEntry;
  const showPicker = POD_TABS.has(tab) && selEntry;

  return (
    <div className="app">
      <div className="topbar">
        <div>
          <h1>Best Ball Simulator · NFL Week {U.meta.week}, {U.meta.season}</h1>
          <div className="sub">{nMine ? `${nMine} of your teams · ${store.pods.length} contests · ${formatsPresent.map((f) => FORMATS[f].name).join(' + ')}` : 'Upload your DraftKings / Underdog contest CSVs to begin'} · <DataStamp dataMsg={dataMsg} onRefresh={() => refreshData(true)} /></div>
          <LiveStamp live={live} msg={liveMsg} onCheck={() => runLive(true)} snap={liveGame} cfg={liveCfg} />
        </div>
        <div className="status">
          {modified && <span className="pill flag">custom inputs</span>}
          {podRunning ? (<><span>Simulating contest…</span><div className="progress"><div style={{ width: `${podProgress * 100}%` }} /></div></>)
            : running ? (<><span>Simulating portfolio…</span><div className="progress"><div style={{ width: `${Math.max(...Object.values(portStatus).map((s) => (s && s.running ? s.progress : 0))) * 100}%` }} /></div></>)
              : result ? <span>{result.N.toLocaleString()} sims{result.pinnedCount ? ` · ${result.pinnedCount} player score${result.pinnedCount === 1 ? '' : 's'} locked` : ''}</span> : null}
        </div>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={'tab' + (k === 'needs' && !needsActive ? ' locked' : '')} title={k === 'needs' && !needsActive ? `Unlocks when only 2 games are left (${gsum.final} of ${gsum.total || '?'} are final)` : undefined} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {error && <div className="note">Simulation error: {error}</div>}
      {storageWarn && <div className="note">Your uploads are too large to save in this browser's storage, so they won't survive a refresh. Remove files you no longer need.</div>}

      {showPicker && (
        <div className="picker">
          {formatsPresent.length > 1 && <div className="seg" role="group" aria-label="Contest format">{formatsPresent.map((f) => <button key={f} aria-pressed={fmtView === f} onClick={() => setFmt(f)}>{FORMATS[f].name}</button>)}</div>}
          <label>Team:{' '}
            <select value={selKey} onChange={(e) => { const [pk, tid] = e.target.value.split('|'); selectTeam(pk, tid); }}>
              {groupedOptions.map(([contest, list]) => (
                <optgroup key={contest} label={contest}>
                  {list.map((x) => { const v = evMap.get(x.pod.key + '|' + x.team.id); return <option key={x.team.id} value={x.pod.key + '|' + x.team.id}>{x.of > 1 ? `team ${x.nth} of ${x.of}` : 'your team'} · field of {x.pod.size}{x.pod.lineup === 'sf' ? ' · superflex' : ''}{v !== undefined ? ` · EV ${money(v.ev)}` : ''}</option>; })}
                </optgroup>
              ))}
            </select>
          </label>
          <span className="tiny">{selEntry.pod.contestShort}</span>
        </div>
      )}

      {tab === 'portfolio' && (
        <Portfolio store={{ files }} onFiles={onFiles} removeFile={removeFile} setUsername={setUsername} uploading={uploading} uploadError={uploadError} uploadNote={uploadNote}
          fmt={fmtView} setFmt={setFmt} formatsPresent={formatsPresent} port={port[fmtView]} both={formatsPresent.length > 1 && port.both ? port.both.res : null} status={portStatus[fmtView]} entries={podsByFmt[fmtView]} setPayouts={setPayouts} selectTeam={selectTeam} goTo={setTab} />
      )}
      {tab === 'board' && (
        <LiveBoard podsByFmt={podsByFmt} port={port} status={portStatus} simSettings={simSettings} live={live} liveGame={liveGame} hist={hist} axis={axis}
          selectTeam={selectTeam} goTo={setTab} clearHistory={clearHistory} />
      )}
      {tab === 'needs' && (
        store.pods.length
          ? <Needs items={needs.items} status={needs.status} refresh={needs.refresh} cfg={needsCfg} setCfg={setNeedsCfg} live={live} active={needsActive}
              selectTeam={selectTeam} goTo={setTab} formatsPresent={formatsPresent} />
          : <div className="card">Upload a DraftKings or Underdog contest CSV on the <a href="#" onClick={(e) => { e.preventDefault(); setTab('portfolio'); }}>Portfolio</a> tab first.</div>
      )}
      {tab === 'pleverage' && (
        <PortfolioLeverage ports={port} status={portStatus} podsByFmt={podsByFmt} formatsPresent={formatsPresent} goTo={setTab} />
      )}
      {tab === 'search' && (
        store.pods.length
          ? <PlayerSearch pods={pods} evMap={evMap} status={portStatus} live={!!(liveCfg.on && liveGame && liveGame.inPlay > 0)} selectTeam={selectTeam} goTo={setTab} state={search} setState={setSearch} />
          : <div className="card">Upload a DraftKings or Underdog contest CSV on the <a href="#" onClick={(e) => { e.preventDefault(); setTab('portfolio'); }}>Portfolio</a> tab first.</div>
      )}
      {tab === 'nearmiss' && <NearMiss nm={nearMiss} simSettings={simSettings} podsByFmt={podsByFmt} port={port} ui={missUi} setUi={setMissUi} />}
      {POD_TABS.has(tab) && needsData && <div className="card">Upload a DraftKings or Underdog contest CSV on the <a href="#" onClick={(e) => { e.preventDefault(); setTab('portfolio'); }}>Portfolio</a> tab first.</div>}
      {POD_TABS.has(tab) && !needsData && !result && !error && <div className="card">Simulating this contest…</div>}
      {result && viewData && tab === 'pod' && (
        <div className="seg subtabs" role="tablist" aria-label="Pod views">
          {SUBS.map(([k, l]) => <button key={k} role="tab" aria-pressed={sub === k} onClick={() => setSub(k)}>{l}</button>)}
        </div>
      )}
      {result && viewData && tab === 'pod' && sub === 'overview' && <Overview key={selKey} data={viewData} result={result} baseline={baseline} slots={slots} goTo={setTab} settings={settings} setSettings={setSettings} pins={selEntry.format === 'dk' ? simSettings.actual : simSettings.actualUD} games={liveGames} liveMap={liveEntries ? liveEntries[selEntry.format] : null} inPlay={!!(liveCfg.on && liveGame && liveGame.inPlay > 0)} hist={hist} axis={axis} />}
      {result && viewData && tab === 'pod' && sub === 'leverage' && <Leverage key={selKey} data={viewData} result={result} slots={slots} />}
      {result && viewData && tab === 'pod' && sub === 'h2h' && <Matrix data={viewData} result={result} slots={slots} />}
      {result && viewData && tab === 'pod' && sub === 'slate' && <Slate key={selKey} data={viewData} result={result} slots={slots} />}
      {result && viewData && tab === 'pod' && sub === 'ownership' && <Ownership key={selKey} data={viewData} slots={slots} />}
      {tab === 'inputs' && <LiveCard cfg={liveCfg} setCfg={setLiveCfg} snap={liveGame} msg={liveGameMsg} onRefresh={() => pollNow.current && pollNow.current()} />}
      {tab === 'inputs' && <ProjImport imp={projImport} error={projError} busy={projBusy} onFile={onProjFile} onClear={clearProj} />}
      {tab === 'inputs' && <Editor players={inputPlayers} settings={settings} setSettings={setSettings} liveFinal={liveMaps} />}
      {tab === 'about' && <About />}
    </div>
  );
}
