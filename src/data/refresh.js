// Runtime refresh of the player universe (injury odds, projections, lines).
//
// The site ships with a copy of the data baked in. A scheduled GitHub Actions run (see
// .github/workflows/deploy.yml) re-scrapes the sources every few hours and republishes both the site and
// a standalone universe.json next to index.html. When the page loads (or the tab regains focus) and the
// data it holds is older than STALE_HOURS, it fetches that file and swaps it in if it is newer.
import { U, setUniverse } from '../lab/labData.js';

export const STALE_HOURS = 3;          // data older than this triggers a check
const RECHECK_MINUTES = 30;            // ...but never check more often than this
const CHECK_KEY = 'bestball-data-check-v1';

export const builtMs = (u = U) => Date.parse(u.meta.builtAt || u.meta.built) || 0;
export const ageHours = (u = U) => (Date.now() - builtMs(u)) / 3.6e6;

function valid(u) {
  return u && u.meta && Array.isArray(u.players) && u.players.length > 200 && Array.isArray(u.games)
    && u.boostDK && u.boostUD && u.players.every((p) => p && p.id !== undefined && p.name && typeof p.p === 'number');
}

// -> { status: 'fresh' | 'recent' | 'unavailable' | 'updated' | 'current' | 'failed', ... }
export async function checkForNewerData({ force = false } = {}) {
  if (!force) {
    if (ageHours() < STALE_HOURS) return { status: 'fresh' };
    let last = 0;
    try { last = +localStorage.getItem(CHECK_KEY) || 0; } catch { /* storage unavailable */ }
    if (Date.now() - last < RECHECK_MINUTES * 60000) return { status: 'recent' };
  }
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return { status: 'unavailable' }; // opened from disk
  // Throttle repeat checks only when nothing newer exists (or the check failed). After an update the bundled
  // copy is still the old one, so the next load must fetch again.
  const mark = (on) => { try { if (on) localStorage.setItem(CHECK_KEY, String(Date.now())); else localStorage.removeItem(CHECK_KEY); } catch { /* ignore */ } };
  try {
    const url = new URL('universe.json', document.baseURI);
    url.searchParams.set('t', Date.now());
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) { mark(true); return { status: 'failed', error: `HTTP ${res.status}` }; }
    const next = await res.json();
    if (!valid(next)) { mark(true); return { status: 'unavailable' }; } // e.g. a dev server answering with index.html
    if (next.meta.week !== U.meta.week || next.meta.season !== U.meta.season) { mark(true); return { status: 'unavailable' }; }
    if (builtMs(next) <= builtMs()) { mark(true); return { status: 'current' }; }
    setUniverse(next);
    mark(false);
    return { status: 'updated' };
  } catch (e) {
    mark(true);
    return { status: 'failed', error: e.message };
  }
}
