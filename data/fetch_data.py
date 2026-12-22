"""
Download the raw public data used by the simulator.

    python data/fetch_data.py

Sources (all public, no login):
  * Sleeper API  - RotoWire stat-line projections for the week + the player database (team, injury status)
  * ESPN         - the week's schedule (kickoff times) and DraftKings spreads / totals

Availability is binary and comes from these two Sleeper files (see build_data.py): a player with a projection
plays unless Sleeper lists him Out / IR / Doubtful; one without a projection is out. No injury report is scraped.

Everything lands in data/raw/. build_data.py reads from there, so you can re-run fetch + build any time
(the deploy workflow does it every few hours).
"""
import json
import sys
import urllib.request
from pathlib import Path

RAW = Path(__file__).parent / "raw"
RAW.mkdir(exist_ok=True)
UA = {"User-Agent": "Mozilla/5.0"}
SEASON, WEEK = 2026, 16   # the one place to change the week

ESPN_URL = f"https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week={WEEK}&seasontype=2&dates={SEASON}"
SLEEPER_PROJ_URL = (f"https://api.sleeper.com/projections/nfl/{SEASON}/{WEEK}?season_type=regular"
                    "&position[]=QB&position[]=RB&position[]=WR&position[]=TE&order_by=pts_ppr")


def get(url, timeout=120):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def main():
    # --- ESPN schedule + lines (fetched first: it is small, and a wrong week stops everything before anything is overwritten)
    print("ESPN schedule and lines ...")
    sb = json.loads(get(ESPN_URL))
    wk = (sb.get("week") or {}).get("number")
    if wk != WEEK:
        sys.exit(f"ERROR: ESPN's scoreboard is showing week {wk}, not week {WEEK}; not overwriting the raw files")
    print(f"  {len(sb.get('events', []))} games")

    # --- Sleeper -----------------------------------------------------------
    print("Sleeper projections ...")
    proj = json.loads(get(SLEEPER_PROJ_URL))
    print("Sleeper player database (large) ...")
    players = json.loads(get("https://api.sleeper.app/v1/players/nfl"))
    keep = {}
    for pid, p in players.items():
        if p.get("position") in ("QB", "RB", "WR", "TE") and p.get("full_name"):
            keep[pid] = {k: p.get(k) for k in (
                "full_name", "first_name", "last_name", "position", "team", "status",
                "injury_status", "injury_body_part", "injury_notes", "years_exp", "depth_chart_order")}
    (RAW / "espn_scoreboard.json").write_text(json.dumps(sb))
    (RAW / "sleeper_proj.json").write_text(json.dumps(proj))
    (RAW / "sleeper_players.json").write_text(json.dumps(keep))
    print(f"  {len(proj)} projection rows, {len(keep)} players")


if __name__ == "__main__":
    main()
