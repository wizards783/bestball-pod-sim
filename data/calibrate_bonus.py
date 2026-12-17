"""
Calibrate the yardage-bonus model used to turn a FanDuel ceiling into an Underdog (half PPR, no bonus) ceiling.

    python data/calibrate_bonus.py            # needs network; writes src/data/bonus.json

For every QB/RB/WR/TE game this season it computes the Underdog-style score x (half PPR, no bonus) and the
FanDuel-style yardage bonus b (+3 each for 300 pass / 100 rush / 100 rec yards), then fits E[b | x] per
position (isotonic regression over 1-point bins). Given a player's outcome distribution the app can then
integrate b(x) over his top-25% outcomes and subtract it from the FD ceiling.
"""
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_data import SEASON, WEEK  # noqa: E402

OUT = ROOT / "src" / "data" / "bonus.json"
URL = ("https://api.sleeper.com/stats/nfl/{season}/{week}?season_type=regular"
       "&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=pts_ppr")
XMAX = 60


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())


def g(st, k):
    return float(st.get(k) or 0)


def ud(st):
    return (0.04 * g(st, "pass_yd") + 4 * g(st, "pass_td") - g(st, "pass_int") + 0.1 * g(st, "rush_yd") + 6 * g(st, "rush_td")
            + 0.5 * g(st, "rec") + 0.1 * g(st, "rec_yd") + 6 * g(st, "rec_td") - 2 * g(st, "fum_lost")
            + 2 * (g(st, "pass_2pt") + g(st, "rush_2pt") + g(st, "rec_2pt")))


def bonus(st):
    return 3.0 * ((g(st, "pass_yd") >= 300) + (g(st, "rush_yd") >= 100) + (g(st, "rec_yd") >= 100))


def pav(y, w):
    """Pool-adjacent-violators: weighted non-decreasing fit."""
    blocks = [[v, wt, 1] for v, wt in zip(y, w)]
    out = []
    for b in blocks:
        out.append(b)
        while len(out) > 1 and out[-2][0] > out[-1][0]:
            b2, b1 = out.pop(), out.pop()
            wt = b1[1] + b2[1]
            out.append([(b1[0] * b1[1] + b2[0] * b2[1]) / wt, wt, b1[2] + b2[2]])
    fit = []
    for v, _, n in out:
        fit += [v] * n
    return fit


def main():
    rows = {p: [] for p in ("QB", "RB", "WR", "TE")}
    for wk in range(1, WEEK):
        data = get(URL.format(season=SEASON, week=wk))
        n = 0
        for r in data:
            st = r.get("stats") or {}
            pos = (r.get("player") or {}).get("position")
            if pos not in rows or not st.get("gp"):
                continue
            if not any(st.get(k) for k in ("pass_att", "rush_att", "rec_tgt", "rec")):
                continue
            rows[pos].append((ud(st), bonus(st)))
            n += 1
        print(f"week {wk}: {n} player-games")
    table = {}
    for pos, rs in rows.items():
        xs = np.array([r[0] for r in rs]); bs = np.array([r[1] for r in rs])
        bins = np.clip(np.floor(xs).astype(int), 0, XMAX)
        mean_b, wts = [], []
        for k in range(XMAX + 1):
            m = bins == k
            wts.append(float(m.sum()))
            mean_b.append(float(bs[m].mean()) if m.any() else np.nan)
        # fill empty bins from the neighbours, then enforce monotonicity with weights (min weight 0.5 for filled bins)
        s = np.array(mean_b)
        idx = np.arange(XMAX + 1)
        ok = ~np.isnan(s)
        s = np.interp(idx, idx[ok], s[ok])
        w = np.array([max(x, 0.5) for x in wts])
        fit = pav(list(s), list(w))
        table[pos] = [round(float(v), 4) for v in fit]
        print(f"{pos}: {len(rs)} games; E[bonus | x] at x=5/10/15/20/25/30/40: "
              + ", ".join(f"{table[pos][x]:.2f}" for x in (5, 10, 15, 20, 25, 30, 40)) + f"  (avg bonus {bs.mean():.2f})")
    OUT.write_text(json.dumps({"xmax": XMAX, "season": SEASON, "throughWeek": WEEK - 1, "table": table}, separators=(",", ":")), encoding="utf-8")
    print("wrote", OUT.relative_to(ROOT))


if __name__ == "__main__":
    main()
