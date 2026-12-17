"""
Turn the raw public downloads in data/raw plus data/overrides.json into
src/data/universe.json, the single data file the React app bundles.

    python data/build_data.py

For every NFL QB/RB/WR/TE on a team it produces:
  * mean points *if the player plays* under both DraftKings scoring (PPR, +3 at 100 rush/rec and 300 pass yards)
    and Underdog scoring (half PPR, no bonuses) - a blend of RotoWire stat-line projections and PropSims output
  * a two-piece lognormal shape (sigLo / sigHi) calibrated on PropSims' p10 / median / p85 quantiles
  * p(play) from overrides > PropSims chance-to-play > Sleeper injury status
  * team / opponent / game and a depth rank (drives correlation)
and the teammate "boost" tables (how much of an absent player's workload each teammate absorbs).
"""
import argparse
import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import SEASON, WEEK  # noqa: E402  (single place to change the week)

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "src" / "data" / "universe.json"
OVR = json.loads((ROOT / "data" / "overrides.json").read_text(encoding="utf-8"))

Z10, Z85 = 1.2815516, 1.0364334  # normal quantiles for p10 and p85
SQ2 = math.sqrt(2.0)


def Phi(x):
    return 0.5 * (1 + math.erf(x / SQ2))


def norm(n):
    n = n.lower().replace(".", "").replace("'", "").replace("’", "")
    n = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", n)
    return " ".join(re.sub(r"[^a-z ]", "", n).split())


TEAM_FIX = {"JAC": "JAX", "LA": "LAR", "WSH": "WAS"}
NICK = {
    "49ers": "SF", "Bears": "CHI", "Bengals": "CIN", "Bills": "BUF", "Broncos": "DEN", "Browns": "CLE",
    "Buccaneers": "TB", "Cardinals": "ARI", "Chargers": "LAC", "Chiefs": "KC", "Colts": "IND", "Commanders": "WAS",
    "Cowboys": "DAL", "Dolphins": "MIA", "Eagles": "PHI", "Falcons": "ATL", "Giants": "NYG", "Jaguars": "JAX",
    "Jets": "NYJ", "Lions": "DET", "Packers": "GB", "Panthers": "CAR", "Patriots": "NE", "Raiders": "LV",
    "Rams": "LAR", "Ravens": "BAL", "Saints": "NO", "Seahawks": "SEA", "Steelers": "PIT", "Texans": "HOU",
    "Titans": "TEN", "Vikings": "MIN",
}


def fixt(t):
    return TEAM_FIX.get(t, t)


# --------------------------------------------------------------------------- DK scoring from stat lines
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
    return base, bonus


def ud_points(st):
    """Underdog best-ball scoring: half PPR, no yardage bonuses, fumbles lost -2."""
    g = lambda k: float(st.get(k) or 0)
    return (0.04 * g("pass_yd") + 4 * g("pass_td") - g("pass_int") + 0.1 * g("rush_yd") + 6 * g("rush_td")
            + 0.5 * g("rec") + 0.1 * g("rec_yd") + 6 * g("rec_td") - 2 * g("fum_lost")
            + 2 * (g("pass_2pt") + g("rush_2pt") + g("rec_2pt")))


# teammate workload redistribution used for the player universe (same rules as the pod build)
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


def mean_from_quantiles(med, s_lo, s_hi):
    """Mean of a two-piece lognormal with the given median and lower/upper sigmas."""
    return med * (math.exp(s_lo ** 2 / 2) * Phi(-s_lo) + math.exp(s_hi ** 2 / 2) * Phi(s_hi))


def median_from_mean(mean, s_lo, s_hi):
    return mean / (math.exp(s_lo ** 2 / 2) * Phi(-s_lo) + math.exp(s_hi ** 2 / 2) * Phi(s_hi))


# --------------------------------------------------------------------------- parsers for scraped text
def parse_propsims_rankings(txt):
    out = {}
    pat = re.compile(r"^\s*(QB|RB|WR|TE)(\d+) \| (.+?) ([A-Z]{2,3}) (?:vs|at) ([A-Z]{2,3}) \| (?:vs|at) [A-Z]{2,3} \| "
                     r"([\d.]+) \| ([\d.]+) \| ([\d.]+) \| ([A-Za-z]+)( \(Q\))?", re.M)
    for m in pat.finditer(txt):
        pos, _, name, team, opp, med, p10, p85, call, q = m.groups()
        out[norm(name)] = dict(name=name, pos=pos, team=fixt(team), opp=fixt(opp), med=float(med), p10=float(p10),
                               p85=float(p85), q=bool(q))
    return out


def parse_propsims_dk(txt):
    out = {}
    pat = re.compile(r"^\s*(.+?)(?: Q)? (QB|RB|WR|TE) · ([A-Z]{2,3}) (?:vs|at) ([A-Z]{2,3}) \| \$([\d,]+) \| "
                     r"([\d.]+)\*? \| ([\d.]+|—) \|", re.M)
    for m in pat.finditer(txt):
        name, pos, team, opp, sal, med, ceil = m.groups()
        out[norm(name)] = dict(name=name, pos=pos, salary=int(sal.replace(",", "")), med=float(med),
                               p85=float(ceil) if ceil != "—" else None)
    return out


def parse_propsims_injury(txt):
    out = {}
    pat = re.compile(r"^(.+?) ([A-Z]{2,3}) (QB|RB|WR|TE) \| (?:QB|RB|WR|TE) \| ([^|]+?) \| [^|]*\| (\d+)%? \|", re.M)
    for m in pat.finditer(txt):
        name, team, pos, status, chance = m.groups()
        out[norm(name)] = dict(name=name, status=status.strip(), p=int(chance) / 100)
    # rows with "—" chance (IR etc)
    pat2 = re.compile(r"^(.+?) ([A-Z]{2,3}) (QB|RB|WR|TE) \| (?:QB|RB|WR|TE) \| ([^|]+?) \| [^|]*\| — \|", re.M)
    for m in pat2.finditer(txt):
        name, team, pos, status = m.groups()
        out.setdefault(norm(name), dict(name=name, status=status.strip(), p=0.0 if "Injured Reserve" in status else None))
    return out


def parse_dk_injury_headings(txt):
    games = {}
    for m in re.finditer(r"^(?:\S.*?) (?:at) (.+?) \((\w+), (\d+:\d+ [ap]\.m\.) ET\)", txt, re.M):
        pass
    for m in re.finditer(r"^([A-Za-z0-9 ]+?) at ([A-Za-z0-9 ]+?) \((\w+day), (\d+:\d+) ([ap])\.m\. ET\)", txt, re.M):
        a, h, day, hm, ap = m.groups()
        if a.strip() in NICK and h.strip() in NICK:
            games[(NICK[a.strip()], NICK[h.strip()])] = dict(day=day[:3], time=f"{hm} {'PM' if ap == 'p' else 'AM'} ET")
    return games


def parse_fox_odds(txt):
    games = []
    day = None
    for line in txt.splitlines():
        line = line.strip()
        m = re.match(r"^(THURSDAY|FRIDAY|SATURDAY|SUNDAY|MONDAY), (DEC\.|JAN\.) (\d+)", line)
        if m:
            day = m.group(1)[:3].title()
            continue
        m = re.match(r"^([A-Za-z0-9]+)\s+@\s+([A-Za-z0-9]+)$", line)
        if m and m.group(1) in NICK and m.group(2) in NICK:
            games.append({"away": NICK[m.group(1)], "home": NICK[m.group(2)], "day": day})
            continue
        m = re.match(r"^Spread: (\S+) ([+-][\d.]+) Moneyline: .*O/U: ([\d.]+)", line)
        if m and games and "spread" not in games[-1]:
            fav, sp, tot = m.groups()
            fav_t = NICK.get(fav)
            games[-1].update(spread=float(sp), fav=fav_t, total=float(tot))
    return games


# --------------------------------------------------------------------------- main build
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", help="output path (default: src/data/universe.json)")
    args = ap.parse_args()
    out_path = Path(args.out) if args.out else OUT
    sl_proj = json.loads((RAW / "sleeper_proj.json").read_text())
    sl_pl = json.loads((RAW / "sleeper_players.json").read_text())
    ps_rank = parse_propsims_rankings((RAW / "propsims_rankings.txt").read_text(encoding="utf-8"))
    ps_dk = parse_propsims_dk((RAW / "propsims_dk.txt").read_text(encoding="utf-8"))
    ps_inj = parse_propsims_injury((RAW / "propsims_injury.txt").read_text(encoding="utf-8"))
    dk_heads = parse_dk_injury_headings((RAW / "dk_injury.txt").read_text(encoding="utf-8"))
    fox = parse_fox_odds((RAW / "fox_odds.txt").read_text(encoding="utf-8"))
    print(f"parsed: propsims rank {len(ps_rank)}, propsims dk {len(ps_dk)}, injury rows {len(ps_inj)}, "
          f"dk headings {len(dk_heads)}, fox games {len(fox)}")
    # Refuse to publish a half-empty dataset (a source page moved, was blocked, or changed layout).
    # The scheduled deploy catches this failure and keeps the last good universe.json instead.
    for label, n, lo in (("propsims rankings", len(ps_rank), 60), ("propsims dk", len(ps_dk), 100), ("fox games", len(fox), 8)):
        if n < lo:
            sys.exit(f"ERROR: only {n} {label} rows parsed (expected at least {lo}); not overwriting universe.json")

    # ---- Sleeper universe
    uni = {}
    for r in sl_proj:
        p = sl_pl.get(str(r["player_id"]))
        st = r["stats"]
        if not p or not st.get("pts_ppr"):
            continue
        base, bonus = dk_points(st)
        uni[norm(p["full_name"])] = dict(
            pid=r["player_id"], name=p["full_name"], pos=p["position"], team=fixt(r.get("team") or p["team"] or ""),
            opp=fixt(r.get("opponent") or ""), inj=p.get("injury_status"), status=p.get("status"),
            ppr=float(st["pts_ppr"]), dk_base=base, dk_bonus=bonus, dk=base + bonus, ud=ud_points(st),
            injbody=p.get("injury_body_part"))
    print("Sleeper players with projection:", len(uni))
    if len(uni) < 200:
        sys.exit(f"ERROR: only {len(uni)} Sleeper players with projections (expected 200+); not overwriting universe.json")

    # bonus model for PropSims PPR -> DK (quadratic fit per position on RotoWire data)
    bonus_fit = {}
    for pos in ("QB", "RB", "WR", "TE"):
        xs = np.array([u["ppr"] for u in uni.values() if u["pos"] == pos and u["ppr"] >= 3])
        ys = np.array([u["dk_bonus"] for u in uni.values() if u["pos"] == pos and u["ppr"] >= 3])
        bonus_fit[pos] = np.polyfit(xs, ys, 2) if len(xs) > 8 else np.array([0, 0.05, 0])

    def bonus_for(pos, ppr_mean):
        return max(0.0, float(np.polyval(bonus_fit[pos], ppr_mean)))

    # ---- sigma calibration from PropSims quantiles
    rows = []
    for k, v in ps_rank.items():
        if v["p10"] <= 0.3:
            s_lo = 1.6
        else:
            s_lo = math.log(v["med"] / v["p10"]) / Z10
        s_hi = math.log(v["p85"] / v["med"]) / Z85
        mean_ppr = mean_from_quantiles(v["med"], min(s_lo, 1.6), s_hi)
        rows.append(dict(k=k, pos=v["pos"], med=v["med"], s_lo=min(s_lo, 1.6), s_hi=s_hi, mean=mean_ppr))
    cal = pd.DataFrame(rows)
    fits = {}
    for pos in ("QB", "RB", "WR", "TE"):
        d = cal[cal.pos == pos]
        X = np.column_stack([np.ones(len(d)), np.log(d["mean"])])
        fits[pos] = (np.linalg.lstsq(X, d["s_lo"], rcond=None)[0], np.linalg.lstsq(X, d["s_hi"], rcond=None)[0])
        print(f"sigma fit {pos}: n={len(d)} lo={fits[pos][0].round(3)} hi={fits[pos][1].round(3)} "
              f"mean s_lo={d.s_lo.mean():.2f} s_hi={d.s_hi.mean():.2f}")

    def sigma_default(pos, mean):
        x = np.array([1.0, math.log(max(mean, 0.8))])
        lo = float(np.clip(fits[pos][0] @ x, 0.25, 1.7))
        hi = float(np.clip(fits[pos][1] @ x, 0.25, 1.3))
        return lo, hi

    # ---- availability probabilities
    ovr_p = OVR["p_play"]

    THRESH = OVR.get("round_up_threshold", 1.01)

    def p_play_for(name, sp, team_known=True):
        p, note, src = _p_play_raw(name, sp)
        if THRESH <= p < 1.0:
            note = (note + " " if note else "") + f"[{round(p * 100)}% rounded up to 100%]"
            p = 1.0
        return p, note, src

    def _p_play_raw(name, sp):
        k = norm(name)
        for on, v in ovr_p.items():
            if norm(on) == k:
                return v["p"], v["note"], "override"
        if k in ps_inj and ps_inj[k]["p"] is not None:
            return ps_inj[k]["p"], f"PropSims: {ps_inj[k]['status']}", "propsims"
        st = sp.get("injury_status")
        if not sp.get("team"):
            return 0.0, "No NFL team", "sleeper"
        if st in ("Out", "IR", "PUP", "Sus", "NA"):
            return 0.0, f"Sleeper: {st}", "sleeper"
        if st == "Doubtful":
            return 0.08, "Sleeper: Doubtful", "sleeper"
        if st == "Questionable":
            return 0.65, "Sleeper: Questionable", "sleeper"
        return 1.0, "", "default"

    # ---- schedule map
    gmap = {}
    for g in fox:
        h = dk_heads.get((g["away"], g["home"]), {})
        gid = f"{g['away']}@{g['home']}"
        g["id"] = gid
        g["time"] = h.get("time", "")
        g["day"] = h.get("day", g.get("day"))
        gmap[g["away"]] = g
        gmap[g["home"]] = g
    team_game = {t: g for t, g in gmap.items()}

    # ---- build player records (rostered + context teammates)
    def build_record(pid, sp, rostered):
        k = norm(sp["full_name"])
        u = uni.get(k)
        name = sp["full_name"]
        pos = sp["position"]
        team = fixt(sp.get("team") or "")
        sources = {}
        if u:
            sources["rotowire"] = round(u["dk"], 2)
        r = ps_rank.get(k)
        d = ps_dk.get(k)
        s_lo = s_hi = None
        if r:
            s_lo = min(1.6, math.log(r["med"] / r["p10"]) / Z10) if r["p10"] > 0.3 else 1.6
            s_hi = math.log(r["p85"] / r["med"]) / Z85
            ps_ppr_mean = mean_from_quantiles(r["med"], s_lo, s_hi)
            sources["propsims_ppr"] = round(ps_ppr_mean + bonus_for(pos, ps_ppr_mean), 2)
        if d and d["p85"] and d["med"] > 0:
            sh = math.log(d["p85"] / d["med"]) / Z85 if d["p85"] > d["med"] else 0.4
            sl = s_lo if s_lo is not None else sigma_default(pos, d["med"])[0]
            sources["propsims_dk"] = round(mean_from_quantiles(d["med"], sl, sh), 2)
            if s_hi is None:
                s_hi = sh
            if s_lo is None:
                s_lo = sl
        vals = []
        if "rotowire" in sources:
            vals.append(sources["rotowire"])
        ps_vals = [sources[x] for x in ("propsims_ppr", "propsims_dk") if x in sources]
        if ps_vals:
            vals.append(sum(ps_vals) / len(ps_vals))
        mean = sum(vals) / len(vals) if vals else 0.0
        if s_lo is None:
            s_lo, s_hi = sigma_default(pos, mean) if mean > 0 else (1.0, 0.8)
        # clamp sigmas into a sane band
        s_lo = float(np.clip(s_lo, 0.25, 1.7))
        s_hi = float(np.clip(s_hi, 0.25, 1.3))
        p, pnote, psrc = p_play_for(name, sp)
        opp = (u or {}).get("opp") or (ps_rank.get(k) or {}).get("opp") or ""
        g = team_game.get(team)
        if g and not opp:
            opp = g["home"] if g["away"] == team else g["away"]
        return dict(id=pid, name=name, pos=pos, team=team, opp=opp, game=(g or {}).get("id"),
                    home=bool(g and g["home"] == team), mean=round(mean, 2), sigLo=round(s_lo, 3),
                    sigHi=round(s_hi, 3), p=round(p, 3), pDefault=round(p, 3), pNote=pnote, pSrc=psrc,
                    sources=sources, rostered=rostered, sleeperInj=sp.get("injury_status"),
                    ownedBy=[])

    # ---- player universe (every QB/RB/WR/TE on an NFL team)
    ud_fit = {}
    for pos in ("QB", "RB", "WR", "TE"):
        xs = np.array([u["dk"] for u in uni.values() if u["pos"] == pos and u["dk"] >= 3])
        ys = np.array([u["ud"] - u["dk"] for u in uni.values() if u["pos"] == pos and u["dk"] >= 3])
        ud_fit[pos] = np.polyfit(xs, ys, 2) if len(xs) > 8 else np.array([0, -0.1, 0])
    urecs = {}
    for pid, sp_ in sl_pl.items():
        if not sp_.get("team"):
            continue
        r_ = build_record(pid, sp_, False)
        u_ = uni.get(norm(sp_["full_name"]))
        if r_["mean"] <= 0:
            r_["meanUD"] = 0.0
        else:
            delta = (u_["ud"] - u_["dk"]) if u_ else float(np.polyval(ud_fit[r_["pos"]], r_["mean"]))
            r_["meanUD"] = round(max(0.0, r_["mean"] + delta), 2)
        urecs[pid] = r_
    ulist = list(urecs.values())
    by_tp2 = {}
    for r_ in ulist:
        by_tp2.setdefault((r_["team"], r_["pos"]), []).append(r_)
    for lst in by_tp2.values():
        lst.sort(key=lambda r_: -r_["mean"])
        for i, r_ in enumerate(lst):
            r_["depth"] = i + 1
    boost_dk, base_dk = compute_boosts(ulist, "mean")
    boost_ud, base_ud = compute_boosts(ulist, "meanUD")
    uni_out = []
    for r_ in ulist:
        d_ = dict(id=r_["id"], name=r_["name"], pos=r_["pos"], team=r_["team"], opp=r_["opp"], game=r_["game"], home=r_["home"],
                  mean=r_["mean"], meanUD=r_["meanUD"], baseMean=base_dk[r_["id"]], baseMeanUD=base_ud[r_["id"]],
                  sigLo=r_["sigLo"], sigHi=r_["sigHi"], p=r_["p"], depth=r_["depth"], inj=r_["sleeperInj"])
        if r_["pNote"]:
            d_["pNote"] = r_["pNote"]
        uni_out.append(d_)
    uni_path = out_path.parent / "universe.json"
    uni_path.write_text(json.dumps(dict(
        meta=dict(sigFit={k: dict(lo=[round(float(x), 3) for x in v[0]], hi=[round(float(x), 3) for x in v[1]]) for k, v in fits.items()},
                  built=datetime.now(timezone.utc).strftime("%Y-%m-%d"), builtAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), week=WEEK, season=SEASON,
                  formats=dict(dk="DraftKings best ball: PPR, +3 at 100 rush/rec yds and 300 pass yds, 20 rounds",
                               ud="Underdog best ball: half PPR, no bonuses, 18 rounds")),
        players=uni_out, boostDK=boost_dk, boostUD=boost_ud, games=fox), separators=(",", ":")), encoding="utf-8")
    print("wrote", uni_path.relative_to(ROOT) if uni_path.is_relative_to(ROOT) else uni_path, f"({uni_path.stat().st_size/1024:.0f} KB, {len(uni_out)} players)")


if __name__ == "__main__":
    main()
