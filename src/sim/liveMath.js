// Pure maths for in-game ("live") projections, shared by the engine and the live-data layer.
//
// While a game is in progress a player's final score = points so far + what he scores in the rest of the game.
//   remaining mean   = pre-game mean x share of the game left x game-script factor
//   remaining spread = the pre-game spread rescaled for the time left (see sigmaRem)

// Game-script strength: how much a lopsided score shifts a position's remaining workload at full effect (tilt = +-1).
// Leading teams run the ball and bleed the clock; trailing teams throw. These are judgement-based, not fitted.
// Tuned down after the first live games looked too RB-heavy for leading teams: RB 0.22 -> 0.12, QB 0.18 -> 0.13, WR 0.22 -> 0.15, TE 0.20 -> 0.14.
export const SCRIPT_K = { QB: -0.13, RB: 0.12, WR: -0.15, TE: -0.14 };
export const SIGMA_CAP = 2.0;             // keeps a nearly-finished game's lognormal from producing absurd tails
export const MIN_REMAINING = 0.0005;      // share of the game; a finished game still has a sliver so nothing divides by 0

// How far the score is from what the pre-game line expected, squashed to [-1, 1]. Positive = this team is ahead of
// script. A lead matters more the less time is left to erase it.
//   surprise = (score margin now) - (pre-game expected final margin x share of the game already played)
export function scriptTilt(surprise, fRem) {
  return Math.tanh(surprise / (8 + 20 * Math.max(0, Math.min(1, fRem))));
}

// Multiplier on a player's remaining expected points for the current game script.
export function scriptFactor(pos, tilt, strength = 1) {
  const k = SCRIPT_K[pos] === undefined ? 0 : SCRIPT_K[pos];
  return Math.max(0.5, Math.min(1.5, 1 + k * tilt * strength));
}

// Log-sigma of the REMAINING score. A game's points are a sum over plays, so the standard deviation grows like the
// square root of the plays and the mean grows like the plays: relative spread (CV) scales as 1/sqrt(share left).
// lognormal: CV^2 = exp(s^2) - 1  =>  s_rem = sqrt(ln(1 + (exp(s^2) - 1) / r)).
export function sigmaRem(sigma, r) {
  const rr = Math.max(MIN_REMAINING, Math.min(1, r));
  return Math.min(SIGMA_CAP, Math.sqrt(Math.log(1 + (Math.exp(sigma * sigma) - 1) / rr)));
}

// A player with no stat line yet may be inactive. The longer the game runs without him touching the ball, the less
// likely he is to be playing: P(no line | active) ~ (1 - elapsed)^2. Only used for players whose chance to play is < 1.
export function posteriorActive(p, elapsed) {
  if (p >= 1 || p <= 0 || elapsed <= 0.1) return p;
  const q = Math.pow(Math.max(0, 1 - elapsed), 2);
  const a = p * q;
  return a / (a + (1 - p));
}
