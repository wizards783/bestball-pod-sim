"""
Download the raw public data used by the simulator.

    python data/fetch_data.py

Sources (all public, no login):
  * Sleeper API  - RotoWire stat-line projections + player/injury database
  * PropSims     - Week-N PPR medians / floors / ceilings, DraftKings medians, injury report
  * DK Network   - injury report text (practice status / news)
  * Fox Sports   - spreads / totals / schedule

Everything lands in data/raw/. build_data.py reads from there, so you can re-run
fetch + build any time new injury news breaks (e.g. Friday final reports, Sunday inactives).
"""
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

RAW = Path(__file__).parent / "raw"
RAW.mkdir(exist_ok=True)
UA = {"User-Agent": "Mozilla/5.0"}
SEASON, WEEK = 2026, 15

PAGES = {
    "propsims_rankings": f"https://propsims.com/articles/fantasy/{SEASON}-week-{WEEK}-fantasy-rankings-ppr/",
    "propsims_dk": "https://propsims.com/dfs/draftkings/",
    "propsims_injury": f"https://propsims.com/articles/fantasy/{SEASON}-week-{WEEK}-fantasy-injury-fallout/",
    "dk_injury": f"https://dknetwork.draftkings.com/{SEASON}/12/15/nfl-injury-report-week-{WEEK}/",
    "fox_odds": f"https://www.foxsports.com/stories/nfl/{SEASON}-27-nfl-odds-week-{WEEK}-lines-spreads-results-all-16-games",
}


def get(url, timeout=120):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def to_text(raw: bytes) -> str:
    s = raw.decode("utf-8", errors="ignore")
    s = re.sub(r"(?is)<(script|style|noscript|svg).*?</\1>", "", s)
    s = re.sub(r"(?i)</(tr|p|div|li|h\d|table)>", "\n", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    s = re.sub(r"[ \t]+", " ", s)
    return re.sub(r"\n\s*\n+", "\n", s)


def main():
    # --- Sleeper -----------------------------------------------------------
    print("Sleeper projections ...")
    proj_url = (f"https://api.sleeper.com/projections/nfl/{SEASON}/{WEEK}?season_type=regular"
                "&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=pts_ppr")
    proj = json.loads(get(proj_url))
    print("Sleeper player database (large) ...")
    players = json.loads(get("https://api.sleeper.app/v1/players/nfl"))
    keep = {}
    for pid, p in players.items():
        if p.get("position") in ("QB", "RB", "WR", "TE") and p.get("full_name"):
            keep[pid] = {k: p.get(k) for k in (
                "full_name", "first_name", "last_name", "position", "team", "status",
                "injury_status", "injury_body_part", "injury_notes", "years_exp", "depth_chart_order")}
    (RAW / "sleeper_proj.json").write_text(json.dumps(proj))
    (RAW / "sleeper_players.json").write_text(json.dumps(keep))
    print(f"  {len(proj)} projection rows, {len(keep)} players")

    # --- HTML pages -> text --------------------------------------------------
    for name, url in PAGES.items():
        try:
            print(name, "...")
            txt = to_text(get(url))
            (RAW / f"{name}.txt").write_text(txt, encoding="utf-8")
            print(f"  {len(txt):,} chars")
        except Exception as e:  # keep going; build_data tolerates missing optional sources
            print(f"  FAILED ({e}); keeping previous copy if any", file=sys.stderr)


if __name__ == "__main__":
    main()
