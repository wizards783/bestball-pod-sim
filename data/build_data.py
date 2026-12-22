"""
Turn the raw public downloads in data/raw into src/data/universe.json,
the single data file the React app bundles.

    python data/build_data.py

For every NFL QB/RB/WR/TE on a team it produces:
  * mean points *if the player plays* under both DraftKings scoring (PPR, +3 at 100 rush/rec and 300 pass yards)
    and Underdog scoring (half PPR, no bonuses), from Sleeper's (RotoWire's) stat-line projection for the week
  * a two-piece lognormal shape (sigLo / sigHi): the generic spread for his position at his projection level
  * p(play): 1 if Sleeper projects him this week and doesn't list him Out / IR / Doubtful, else 0. There is no
    chance-to-play model (a Questionable player simply plays), because there is no good way to price a player's
    performance around an absence. (The Inputs tab can still set any player's Plays % by hand.)
  * team / opponent / game and a depth rank (drives correlation)
and the teammate "boost" tables (how much of an absent player's workload each teammate absorbs; only used when a
Plays % is edited by hand, since Sleeper's projections already account for who is out).

The week's schedule and DraftKings lines come from ESPN's scoreboard.
"""
import argparse
import json
import math
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import SEASON, WEEK  # noqa: E402  (single place to change the week)

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "src" / "data" / "universe.json"

SQ2 = math.sqrt(2.0)


def Phi(x):
    return 0.5 * (1 + math.erf(x / SQ2))


def norm(n):
    n = n.lower().replace(".", "").replace("'", "").replace("’", "")
    n = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", n)
    return " ".join(re.sub(r"[^a-z ]", "", n).split())


TEAM_FIX = {"JAC": "JAX", "LA": "LAR", "WSH": "WAS"}


def fixt(t):
    return TEAM_FIX.get(t, t)


# --------------------------------------------------------------------------- scoring from stat lines
YD_CV = {"pass": 0.30, "rush": 0.70, "rec": 0.80}


def p_over(mean, thr, cv):
    if mean <= 1:
        return 0.0
    s = math.sqrt(math.log(1 + cv * cv))
    mu = math.log(mean) - s * s / 2
    return 1 - Phi((math.log(thr) - mu) / s)


def dk_points(st):
    g = lambda k: float(st.get(k) or 0)
    base = (0.04 * g("pass_yd") + 4 * g("pass_td") - g("pass_int") + 0.1 * g("rush_yd") + 6 * g("rush_td")
            + g("rec") + 0.1 * g("rec_yd") + 6 * g("rec_td") - g("fum_lost")
            + 2 * (g("pass_2pt") + g("rush_2pt") + g("rec_2pt")))
    bonus = (3 * p_over(g("pass_yd"), 300, YD_CV["pass"]) + 3 * p_over(g("rush_yd"), 100, YD_CV["rush"])
             + 3 * p_over(g("rec_yd"), 100, YD_CV["rec"]))
    return base + bonus


def ud_points(st):
    """Underdog best-ball scoring: half PPR, no yardage bonuses, fumbles lost -2."""
    g = lambda k: float(st.get(k) or 0)
    return (0.04 * g("pass_yd") + 4 * g("pass_td") - g("pass_int") + 0.1 * g("rush_yd") + 6 * g("rush_td")
            + 0.5 * g("rec") + 0.1 * g("rec_yd") + 6 * g("rec_td") - 2 * g("fum_lost")
            + 2 * (g("pass_2pt") + g("rush_2pt") + g("rec_2pt")))


# --------------------------------------------------------------------------- availability
# Sleeper's projection feed still carries a full projection for many players it lists as Out / IR (e.g. a QB who
# is Out can have 22 projected points), so "has a projection" is not enough. Availability is binary: a projected
# player plays unless Sleeper lists him with one of these statuses; Questionable (or no status) counts as playing.
NOT_PLAYING = {"Out", "IR", "PUP", "Sus", "NA", "DNR", "COV", "Doubtful"}


# --------------------------------------------------------------------------- outcome spread
# Generic spread by level: sigma = a + b * ln(mean), per position and side of the median, fitted earlier in the
# season on PropSims' p10 / median / p85 for every player. (Same numbers as SIG_FIT in src/lab/labData.js, which
# imported projections use.) Sleeper gives a mean only, so every player gets the curve at his projected level.
SIG_FIT = {
    "QB": dict(lo=[2.253, -0.592], hi=[0.99, -0.219]), "RB": dict(lo=[2.231, -0.536], hi=[1.271, -0.275]),
    "WR": dict(lo=[3.321, -0.857], hi=[1.317, -0.278]), "TE": dict(lo=[3.225, -0.851], hi=[1.346, -0.298]),
}


def sigma_default(pos, mean):
    f = SIG_FIT[pos]
    x = math.log(max(mean, 0.8))
    lo = min(1.7, max(0.25, f["lo"][0] + f["lo"][1] * x))
    hi = min(1.3, max(0.25, f["hi"][0] + f["hi"][1] * x))
    return lo, hi


# --------------------------------------------------------------------------- teammate workload redistribution
BOOST_R = {"RB": 0.50, "WR": 0.55, "TE": 0.45}
BOOST_ALLOC = {"WR": {"WR": .60, "TE": .20, "RB": .20}, "RB": {"RB": .75, "WR": .15, "TE": .10},
               "TE": {"TE": .45, "WR": .40, "RB": .15}}


def compute_boosts(recs, key):
    """recs: list of player dicts. Returns (boost {src:{dst:pts}}, base {id: baseMean}) using mean field `key`."""
    by_team = {}
    for r in recs:
        by_team.setdefault(r["team"], []).append(r)
    boost = {}
    for team, mates in by_team.items():
        if not team:
            continue
        for sr in mates:
            if sr[key] < 1.0:
                continue
            tgt = {}
            if sr["pos"] == "QB":
                for d in mates:
                    if d["id"] != sr["id"] and d["pos"] in ("WR", "TE") and d[key] >= 1.0:
                        tgt[d["id"]] = round(-0.06 * d[key], 3)
            else:
                mass = BOOST_R[sr["pos"]] * sr[key]
                for pos_dst, frac in BOOST_ALLOC[sr["pos"]].items():
                    cand = [d for d in mates if d["id"] != sr["id"] and d["pos"] == pos_dst and d["p"] > 0 and d[key] >= 1.0]
                    tot = sum(d[key] for d in cand)
                    for d in cand:
                        tgt[d["id"]] = round(tgt.get(d["id"], 0) + mass * frac * d[key] / tot, 3)
            if tgt:
                boost[sr["id"]] = tgt
    byid = {r["id"]: r for r in recs}
    base = {}
    for r in recs:
        base[r["id"]] = r[key]
    for sid, tg in boost.items():
        sp_ = byid[sid]["pDefault"]
        if 0 < sp_ < 1:
            for did, v in tg.items():
                base[did] -= (1 - sp_) * v
    for r in recs:
        base[r["id"]] = round(max(base[r["id"]], 0.55 * r[key]), 2)
    return boost, base


# --------------------------------------------------------------------------- ESPN schedule + lines
def nth_sunday(year, month, n, hour_utc):
    d = datetime(year, month, 1, tzinfo=timezone.utc)
    first = d + timedelta(days=(6 - d.weekday()) % 7)
    return (first + timedelta(weeks=n - 1)).replace(hour=hour_utc)


def eastern(t_utc):
    """UTC datetime -> US Eastern wall-clock time (DST from the second Sunday of March to the first of November)."""
    dst = nth_sunday(t_utc.year, 3, 2, 7) <= t_utc < nth_sunday(t_utc.year, 11, 1, 6)
    return t_utc + timedelta(hours=-4 if dst else -5)


def parse_espn_games(sb, prev_games):
    """The week's games as the app expects them: {away, home, id, day, time, spread, fav, total}.
    spread is the favourite's number (negative); a game whose lines ESPN no longer shows keeps its previous ones."""
    games = []
    for e in sb.get("events", []):
        comp = (e.get("competitions") or [{}])[0]
        side = {c["homeAway"]: fixt(c["team"]["abbreviation"]) for c in comp.get("competitors", []) if c.get("team")}
        if "home" not in side or "away" not in side:
            continue
        kick = datetime.strptime(e["date"], "%Y-%m-%dT%H:%MZ").replace(tzinfo=timezone.utc)
        et = eastern(kick)
        g = dict(away=side["away"], home=side["home"], day=et.strftime("%a"), id=f"{side['away']}@{side['home']}",
                 time=f"{et.hour % 12 or 12}:{et.minute:02d} {'PM' if et.hour >= 12 else 'AM'} ET")
        o = (comp.get("odds") or [None])[0] or {}
        home_fav = bool((o.get("homeTeamOdds") or {}).get("favorite"))
        away_fav = bool((o.get("awayTeamOdds") or {}).get("favorite"))
        if o.get("overUnder") is not None and o.get("spread") is not None and (home_fav or away_fav or float(o["spread"]) == 0):
            g.update(spread=(-abs(float(o["spread"]))) or 0.0, fav=side["away"] if away_fav and not home_fav else side["home"],
                     total=float(o["overUnder"]))
        elif g["id"] in prev_games and "spread" in prev_games[g["id"]]:
            old = prev_games[g["id"]]
            g.update(spread=old["spread"], fav=old["fav"], total=old["total"])
        games.append((kick, g))
    games.sort(key=lambda kg: (kg[0], kg[1]["id"]))   # kickoff order
    return [g for _, g in games]


# --------------------------------------------------------------------------- main build
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", help="output path (default: src/data/universe.json)")
    args = ap.parse_args()
    out_path = Path(args.out) if args.out else OUT
    sl_proj = json.loads((RAW / "sleeper_proj.json").read_text())
    sl_pl = json.loads((RAW / "sleeper_players.json").read_text())
    espn = json.loads((RAW / "espn_scoreboard.json").read_text())

    # last published schedule, so a game ESPN has stopped showing lines for keeps them
    prev_games = {}
    uni_path = out_path.parent / "universe.json"
    try:
        prev = json.loads(uni_path.read_text(encoding="utf-8"))
        if prev.get("meta", {}).get("week") == WEEK:
            prev_games = {g["id"]: g for g in prev.get("games", [])}
    except (OSError, ValueError):
        pass
    games = parse_espn_games(espn, prev_games)
    print(f"parsed: {len(games)} games ({sum(1 for g in games if 'spread' in g)} with lines)")

    # Refuse to publish a half-empty dataset (a source moved, was blocked, or has not posted this week yet).
    # The scheduled deploy catches this failure and keeps the last good universe.json instead.
    if len(games) < 8:
        sys.exit(f"ERROR: only {len(games)} games parsed from ESPN (expected at least 8); not overwriting universe.json")
    wk = {r.get("week") for r in sl_proj[:50] if r.get("week") is not None}
    if wk and wk != {WEEK}:
        sys.exit(f"ERROR: Sleeper's projections are for week {sorted(wk)}, not week {WEEK}; not overwriting universe.json")

    # ---- players with a Sleeper projection this week
    uni = {}
    for r in sl_proj:
        pid = str(r["player_id"])
        p = sl_pl.get(pid)
        st = r["stats"]
        if not p or not st.get("pts_ppr"):
            continue
        uni[pid] = dict(team=fixt(r.get("team") or p["team"] or ""), opp=fixt(r.get("opponent") or ""),
                        dk=dk_points(st), ud=ud_points(st))
    print("Sleeper players with projection:", len(uni))
    if len(uni) < 200:
        sys.exit(f"ERROR: only {len(uni)} Sleeper players with projections (expected 200+); not overwriting universe.json")

    # ---- schedule map
    team_game = {}
    for g in games:
        team_game[g["away"]] = g
        team_game[g["home"]] = g

    # ---- player universe (every QB/RB/WR/TE on an NFL team)
    ulist = []
    for pid, sp in sl_pl.items():
        if not sp.get("team"):
            continue
        u = uni.get(pid)
        pos = sp["position"]
        team = u["team"] if u else fixt(sp["team"])
        mean = round(u["dk"], 2) if u else 0.0
        mean_ud = round(u["ud"], 2) if u else 0.0
        s_lo, s_hi = sigma_default(pos, mean) if mean > 0 else (1.0, 0.8)
        g = team_game.get(team)
        opp = (u or {}).get("opp") or ""
        if g and not opp:
            opp = g["home"] if g["away"] == team else g["away"]
        inj = sp.get("injury_status")
        if u and inj in NOT_PLAYING:
            p, note = 0.0, f"Sleeper: {inj} - treated as out (his projection is what he'd score if he played)"
        elif u:
            p, note = 1.0, (f"Sleeper: {inj} - treated as playing" if inj else "")
        else:
            p, note = 0.0, f"No Week {WEEK} Sleeper projection - treated as out" + (f" (Sleeper: {inj})" if inj else "")
        ulist.append(dict(id=pid, name=sp["full_name"], pos=pos, team=team, opp=opp, game=(g or {}).get("id"),
                          home=bool(g and g["home"] == team), mean=mean, meanUD=mean_ud, sigLo=round(s_lo, 3),
                          sigHi=round(s_hi, 3), p=p, pDefault=p, pNote=note, inj=inj))
    by_tp = {}
    for r_ in ulist:
        by_tp.setdefault((r_["team"], r_["pos"]), []).append(r_)
    for lst in by_tp.values():
        lst.sort(key=lambda r_: -r_["mean"])
        for i, r_ in enumerate(lst):
            r_["depth"] = i + 1
    boost_dk, base_dk = compute_boosts(ulist, "mean")
    boost_ud, base_ud = compute_boosts(ulist, "meanUD")
    uni_out = []
    for r_ in ulist:
        d_ = dict(id=r_["id"], name=r_["name"], pos=r_["pos"], team=r_["team"], opp=r_["opp"], game=r_["game"], home=r_["home"],
                  mean=r_["mean"], meanUD=r_["meanUD"], baseMean=base_dk[r_["id"]], baseMeanUD=base_ud[r_["id"]],
                  sigLo=r_["sigLo"], sigHi=r_["sigHi"], p=r_["p"], depth=r_["depth"], inj=r_["inj"])
        if r_["pNote"]:
            d_["pNote"] = r_["pNote"]
        uni_out.append(d_)
    now = datetime.now(timezone.utc)
    uni_path.write_text(json.dumps(dict(
        meta=dict(sigFit=SIG_FIT, built=now.strftime("%Y-%m-%d"), builtAt=now.isoformat(timespec="seconds"), week=WEEK, season=SEASON,
                  formats=dict(dk="DraftKings best ball: PPR, +3 at 100 rush/rec yds and 300 pass yds, 20 rounds",
                               ud="Underdog best ball: half PPR, no bonuses, 18 rounds")),
        players=uni_out, boostDK=boost_dk, boostUD=boost_ud, games=games), separators=(",", ":")), encoding="utf-8")
    print("wrote", uni_path.relative_to(ROOT) if uni_path.is_relative_to(ROOT) else uni_path, f"({uni_path.stat().st_size/1024:.0f} KB, {len(uni_out)} players)")


if __name__ == "__main__":
    main()
