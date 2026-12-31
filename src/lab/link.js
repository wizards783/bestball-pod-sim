// Linking DraftKings and Underdog: both sites are simulated on the same NFL weeks.
//
// The two sites need different scoring, shapes and pinned scores, so each keeps its own simulation. To make week number s the same
// week in both, both simulations get the same player list in the same order (linkIds, passed to buildPodsData as opts.link) and the
// same seed. Every player then draws the same luck on both sites, and what your teams won can be added up week by week.
import { payoutStats } from './payouts.js';

// every rostered player across both sites, in a fixed order; null when only one site is in use (nothing to link)
export function linkIds(podsByFmt) {
  if (!podsByFmt.dk.length || !podsByFmt.ud.length) return null;
  const ids = new Set();
  for (const f of ['dk', 'ud']) podsByFmt[f].forEach((p) => p.teams.forEach((t) => t.players.forEach((id) => ids.add(id))));
  return [...ids].sort();
}

// Your payout across both sites. a, b: portfolio results run with params.samples and the same link. The sites can use different
// numbers of simulated weeks (big fields get fewer); the weeks they share are combined, and the EV uses all of them.
// Returns null when a site has no payouts (its result is a chance to advance, not dollars).
export function combineSites(a, b) {
  if (!a || !b || !a.samples || !b.samples || !a.portfolio.money || !b.portfolio.money) return null;
  const N = Math.min(a.samples.pay.length, b.samples.pay.length);
  const pay = new Float64Array(N);
  let win = 0;
  for (let s = 0; s < N; s++) { pay[s] = a.samples.pay[s] + b.samples.pay[s]; win += a.samples.win[s] | b.samples.win[s]; }
  const ev = a.portfolio.ev + b.portfolio.ev;
  return { N, nTeams: a.portfolio.nTeams + b.portfolio.nTeams, ev, evBase: a.portfolio.evBase + b.portfolio.evBase, pay: { ...payoutStats(pay), ev }, pWinAny: win / N };
}
