// Fit a player's upside to a "ceiling" (the average of his top 25% of outcomes, given that he plays).
//
// The simulator scores a player as  median * exp(sigma(z) * z),  z ~ N(0,1),  with sigma = sLo below the median
// and sHi above it (a two-piece lognormal). Holding the mean and sLo fixed, the top-25% average is a closed form
// in sHi, so we solve for the sHi that reproduces the ceiling.
//
// Underdog has no yardage bonuses but the FanDuel ceiling does (+3 each at 300 pass / 100 rush / 100 rec yards).
// bonus.json (data/calibrate_bonus.py) holds E[bonus | half-PPR points] per position from this season's box scores;
// we integrate it over the player's top-25% outcomes and subtract it from the FD ceiling.
import { Phi, meanRatio } from '../sim/engine.js';
import bonusData from '../data/bonus.json';

export const Z75 = 0.6744897501960817;                 // 75th percentile of a standard normal
const SHI_MIN = 0.2, SHI_MAX = 1.5;

// E[ exp(sHi z) | z > Z75 ]
export const topRatio = (sHi) => Math.exp((sHi * sHi) / 2) * Phi(sHi - Z75) / 0.25;
// ceiling / mean implied by (sLo, sHi)
export const ceilingRatio = (sLo, sHi) => topRatio(sHi) / meanRatio(sLo, sHi);

// sHi so that mean-of-top-25% = ceiling at the given mean; null if the ceiling is not usable
export function sigHiForCeiling(mean, ceiling, sLo) {
  if (!(mean > 0) || !(ceiling > mean * 1.02) || !(sLo > 0)) return null;
  const target = ceiling / mean;
  let lo = SHI_MIN, hi = SHI_MAX;
  if (ceilingRatio(sLo, lo) >= target) return lo;
  if (ceilingRatio(sLo, hi) <= target) return hi;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (ceilingRatio(sLo, mid) < target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

function bonusAt(table, x) {
  if (x <= 0) return table[0];
  const n = table.length - 1;
  if (x >= n) return table[n];
  const i = Math.floor(x), f = x - i;
  return table[i] * (1 - f) + table[i + 1] * f;
}

// E[ yardage bonus | outcome in the top 25% ] for a player with this mean / shape (half-PPR points)
export function topQuartileBonus(pos, mean, sLo, sHi) {
  const table = bonusData.table[pos];
  if (!table) return 0;
  const med = mean / meanRatio(sLo, sHi);
  const a = Z75, b = 5, n = 80, h = (b - a) / n;          // Simpson's rule over z in [Z75, 5]
  const f = (z) => bonusAt(table, med * Math.exp(sHi * z)) * Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  let s = f(a) + f(b);
  for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
  return (s * h / 3) / 0.25;
}

// Underdog sHi from a FanDuel ceiling: remove the yardage bonus a top-25% outcome typically carries.
// expBonus (optional) is the source's own expected bonus for the player (FD projection - half-PPR projection); the
// calibrated bonus curve is scaled so its total over his whole distribution matches it. Returns { sHi, udCeiling } or null.
export function sigHiFromFdCeiling(pos, mean, fdCeiling, sLo, expBonus = null) {
  let sHi = sigHiForCeiling(mean, fdCeiling, sLo);
  if (sHi === null) return null;
  let ceil = fdCeiling;
  for (let it = 0; it < 6; it++) {
    let k = 1;
    if (expBonus !== null && Number.isFinite(expBonus)) {
      const model = expectedBonus(pos, mean, sLo, sHi);
      k = expBonus <= 0.005 ? 0 : model > 0.01 ? Math.min(4, Math.max(0, expBonus / model)) : 1;
    }
    ceil = fdCeiling - k * topQuartileBonus(pos, mean, sLo, sHi);
    const next = sigHiForCeiling(mean, ceil, sLo);
    if (next === null) return { sHi, udCeiling: ceil };
    if (Math.abs(next - sHi) < 1e-4) { sHi = next; break; }
    sHi = next;
  }
  return { sHi, udCeiling: ceil };
}

// expected yardage bonus over a player's whole distribution (for sanity checks against FD proj - half proj)
export function expectedBonus(pos, mean, sLo, sHi) {
  const table = bonusData.table[pos];
  if (!table) return 0;
  const med = mean / meanRatio(sLo, sHi);
  const n = 400, lo = -5, hi = 5, h = (hi - lo) / n;
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const z = lo + i * h;
    const x = med * Math.exp((z < 0 ? sLo : sHi) * z);
    s += bonusAt(table, x) * Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  }
  return s * h / 3;
}
