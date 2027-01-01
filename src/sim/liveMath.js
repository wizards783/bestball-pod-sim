// Pure maths for in-game ("live") projections, shared by the engine and the live-data layer.
//
// While a game is in progress a player's final score = points so far + what he scores in the rest of the game.
//   remaining mean   = pre-game mean x share of his production still to come (drives left, possession, field position) x score factor
//   remaining spread = the pre-game spread rescaled for the time left (see sigmaRem)

// Everything from here to sigmaRem was fitted on ESPN play-by-play of the 2025 regular season (256 games, checked on held-out games),
// scored as PPR points, except where a comment says "judgement". Unit: one average drive.
export const SIGMA_CAP = 2.0;             // keeps a nearly-finished game's lognormal from producing absurd tails
export const MIN_REMAINING = 0.0005;      // share of the game; a finished game still has a sliver so nothing divides by 0
export const DRIVES_PER_GAME = 10.43;     // per team, regulation
const KICK2_DRIVES = 0.24;                // receiving the second-half kickoff: this many drives above average, the other team as many below
const MAX_SHARE = 1.2;                    // a first drive at the goal line can be worth a bit more than an untouched game
const OT_DRIVES = 1.39;                   // average production per team in the games that went to overtime (only 14 of them)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Production comes in three pools that react differently to field position and score. drive = [base, per 100 yds to go, goal-line bump,
// 4th-down factor, 3rd-down factor, bump width in yds]; lead / trail = share lost when far ahead / gained when far behind, late.
const POOLS = {
  rush: { drive: [1.211, -0.300, 1.762, 0.220, 0.615, 2.5], lead: 0, trail: 0 },
  rec: { drive: [0.836, 0.254, -0.372, 0.207, 0.689, 15], lead: 0.727, trail: 0.762 },
  pass: { drive: [1.223, -0.327, -0.562, 0.211, 0.715, 2], lead: 0.668, trail: 0.639 },
};
// Where each position's points come from (judgement).
export const POS_MIX = { QB: { pass: 0.8, rush: 0.2 }, RB: { rush: 0.65, rec: 0.35 }, WR: { rec: 1 }, TE: { rec: 1 } };
const mixed = (pos, f) => Object.entries(POS_MIX[pos] || POS_MIX.WR).reduce((s, [k, w]) => s + w * f(POOLS[k]), 0);

// Seconds left in the current half, and whether a whole second half is still to come.
const halfClock = (remSec, period = 1) => (remSec >= 1800 && period <= 2 ? { h: remSec - 1800, first: true } : { h: Math.max(0, remSec), first: false });

// Overtime, by the rules since 2025: each team gets one possession, then the next score wins. All judgement (few games get there).
const OT_DRIVE_SEC = 170;                                                  // clock one drive uses
const otStart = (sec) => 1 - Math.exp(-Math.max(0, sec) / 150);            // is there time for another drive?
const otTd = (yte) => clamp(0.85 - 0.9 * yte / 100, 0.05, 0.85);           // chance a drive from here ends in a touchdown
const OT_FG = 0.17;
// Next score wins: drives a team should still start when the coming one is its own (mine) or the other team's.
const suddenDeath = (sec, mine) => (sec <= 0 ? 0 : otStart(sec) * ((mine ? 1 : 0) + 0.6 * suddenDeath(sec - OT_DRIVE_SEC, !mine)));
// Chance the team that is behind exactly ties it on its one drive: only then does the leader get the ball again.
function otTieChance(behind, yte) {
  if (behind === 3) return OT_FG;
  const td = Math.min(0.9, 1.3 * otTd(yte));                               // it has to use all four downs
  return behind === 7 ? 0.6 * td : behind === 8 ? 0.48 * td : behind === 6 ? 0.05 * td : 0;   // 7: some go for two and the win
}
// otFirst = chance that a tied overtime is still on its opening possession (0 once both teams have had the ball).
function overtimeFuture({ remSec, ball, yte = 70, margin = 0, otFirst = 0 }) {
  const after = remSec - OT_DRIVE_SEC * Math.min(1, yte / 70);             // clock left once the current drive is over
  if (margin > 0) return otTieChance(margin, yte) * suddenDeath(after, true);
  if (margin < 0) return (ball ? 0 : otStart(remSec)) + otTieChance(-margin, yte) * suddenDeath(after, false);
  const sudden = (1 - Math.min(0.95, otTd(yte) + OT_FG)) * suddenDeath(after, !ball);
  const opening = (ball ? 0 : otStart(after)) + 0.43 * suddenDeath(after - OT_DRIVE_SEC, !!ball);
  return otFirst * opening + (1 - otFirst) * sudden;
}

// Drives a team should still START (not counting one it is on now). It is recomputed from the clock on every update, so time the other
// team burns comes straight out of it. ball = this team has it; yte = yards the team with the ball still needs for a touchdown;
// kick2 = this team receives the second-half kickoff (true / false, undefined = not known).
export function futureDrives(s) {
  const { remSec, period = 1, ball, yte = 65, kick2 } = s;
  if (period >= 5) return overtimeFuture(s);
  const { h, first } = halfClock(remSec, period);
  const turn = ball ? -0.402 * (1 - Math.exp(-h / 652)) : (0.404 - 0.879 * (yte - 50) / 100) * (1 - Math.exp(-h / 398));
  return Math.max(0, 4.819 * h / 1800 + turn) + (first ? 5.379 + (kick2 === true ? KICK2_DRIVES : kick2 === false ? -KICK2_DRIVES : 0) : 0);
}

// What is left of the drive a team is on, for one pool. Near the goal line rushing is worth more and receiving less (few yards left to
// gain); 3rd and 4th downs often end the drive; and it may run out of time in the half.
function currentDrive(pool, { remSec, period = 1, yte = 65, down = 1 }) {
  const [a, b, c, d4, d3, width] = pool.drive;
  const h = period >= 5 ? remSec : halfClock(remSec, period).h;
  return (a + b * yte / 100 + c * Math.exp(-yte / width)) * (down === 4 ? d4 : down === 3 ? d3 : 1) * (1 - Math.exp(-h / (378 * (0.1 + yte / 100))));
}

// Chance of overtime from the current state, x what overtime is worth. Coarse on purpose: few games get there.
function overtimeDrives({ remSec, period = 1, margin }) {
  if (period !== 4 || margin === undefined) return 0;
  const m = Math.abs(margin);
  if (remSec <= 0) return m === 0 ? OT_DRIVES : 0;
  return OT_DRIVES * (m <= 3 ? 0.2 : m <= 8 ? 0.03 : 0);
}

// Share of a full game's production a position still has to come, before any score effect.
//   s = { remSec, period, ball: true | false | null, yte, down, margin }.  ball null (kickoff, halftime, no data) = halfway between the two.
export function remainingShare(pos, s) {
  if (s.ball === null || s.ball === undefined) {
    const at = (ball) => remainingShare(pos, { ...s, ball, yte: 65, down: 1 });
    return (at(true) + at(false)) / 2;
  }
  const cur = s.ball ? mixed(pos, (pool) => currentDrive(pool, s)) : 0;
  return clamp((cur + futureDrives(s) + overtimeDrives(s)) / DRIVES_PER_GAME, MIN_REMAINING, MAX_SHARE);
}

// The score margin, squashed to [-1, 1]. Positive = this team is ahead. A lead matters more the less time is left to erase it.
// The pre-game line is left out on purpose: how good a team is expected to be is already in its players' projections, and in the 2025
// games the plain score predicted the rest of the game better than the score compared with the line.
export function scriptTilt(margin, fRem) {
  const f = clamp(fRem, 0, 1);
  return Math.tanh(margin / (8 + 20 * f)) * (1 - f);
}

// Multiplier on a player's remaining expected points for the current score. A team that is ahead throws (and scores) less, a team that
// is behind throws more; rushing totals hardly move, so a back only feels it through his catches.
export function scriptFactor(pos, tilt, strength = 1) {
  if (!POS_MIX[pos]) return 1;
  return clamp(1 - mixed(pos, (pool) => (tilt > 0 ? pool.lead : pool.trail)) * tilt * strength, 0.2, 2);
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
