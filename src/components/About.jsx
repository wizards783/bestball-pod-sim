import React from 'react';

export default function About() {
  return (
    <div className="card prose">
      <h2>How this works</h2>
      <h3>Contests, scoring &amp; lineups</h3>
      <p><b>DraftKings:</b> PPR; 0.04/pass yd, 4 per pass TD, −1 INT, 0.1/rush &amp; rec yd, 6 per TD, −1 fumble lost, 2 per 2-pt; +3 bonus at 100 rush yds, 100 rec yds or 300 pass yds. <b>Underdog:</b> half-PPR, no yardage bonuses (a player's Underdog projection is his DraftKings one minus the expected bonus, with receptions worth 0.5). Each team's lineup is chosen <i>after</i> the games, exactly like best ball: 1 QB / 2 RB / 3 WR / 1 TE / 1 FLEX (RB/WR/TE), or for Underdog superflex contests 1 QB / 2 RB / 2 WR / 1 TE / FLEX / SUPERFLEX (any of QB/RB/WR/TE). The pod size and the number of teams that advance come from your CSV (DraftKings: <code>advance_per_pod</code>; Underdog: <code>pod_size</code> and <code>advancing_per_pod</code>).</p>
      <h3>Portfolio</h3>
      <p>The Portfolio page simulates every pod in your upload at once, on the same simulated NFL week, so a player you own in several pods moves all of those teams together. It reports how many of your teams are expected to advance, the baseline (each team's advance count ÷ pod size, i.e. what an equally strong team would get), and the full distribution of the number advancing. The "independent" line shows what the distribution would look like if pods did not share players. The single-pod tabs re-simulate the pod of the selected team with more runs for sharper numbers.</p>
      <h3>Projections</h3>
      <p>Each player's mean is the average of (a) RotoWire's stat-line projection converted to DK points, including the expected yardage bonuses, and (b) PropSims' 10,000-sim output (PPR and DraftKings medians converted to means). Players with only one source use that one. Spread of outcomes comes from PropSims' p10 / median / p85 per player, fitted as a two-piece lognormal (right-skewed, with a fatter downside than a plain lognormal); players without PropSims data get a spread regressed on position and projection size.</p>
      <h3>Injuries</h3>
      <p>Each player has a probability of being active. IR and "out" players are 0%. Questionable players use PropSims' chance-to-play adjusted for beat reporting (see notes in the Inputs tab). Anyone at 70% or higher is treated as fully active (100%), so only genuinely doubtful players (below 70%) carry availability risk. When an uncertain player sits in a simulation, his teammates absorb a share of his workload (RB→RB, WR→WR/TE/RB, etc.). Teammates' baselines are reduced by the expected effect so their average stays equal to the published projection. A QB sitting trims his pass catchers slightly.</p>
      <h3>Correlation</h3>
      <p>Players are linked through a Gaussian copula. Same-team: QB↔WR1 .38, WR2 .28, WR3 .18; QB↔TE1 .26; QB↔RB1 .06; WR↔WR .06; RB↔RB −.22 (shared backfield). Opponents in the same game: QB↔QB .12, QB↔WR .14, WR↔WR .07 (shootouts). Different games are independent. Because the <i>same player</i> is simulated once, a player on two rosters moves both teams together. The Inputs tab lets you scale all correlations from 0× to 2×.</p>
      <h3>Rooting guide</h3>
      <p>For every player the simulation records whether he sat, or scored in the bottom / middle / top third of his own outcomes, and how often each team advanced in each case. The difference is the swing shown on the Leverage tab. It includes indirect effects (a QB booming lifts his own WRs' scores too).</p>
      <p><b>Pod standings.</b> At the top of the Pod overview, every team in the pod with its <i>live</i> best-ball points (the lineup of what each player has already scored, final or in progress) and its <i>projected</i> points (the simulation's average final score). Sort by either; both always show, with a dashed line at the advance cut and each team's live margin to it.</p>
      <p><b>Find by player.</b> Add one or more players to list every team that holds them (all of them, or any), with its contest, pod and advance odds from the portfolio simulation, so the odds move with the in-game projections. Search your own teams or every team in your pods, and click a row to open that pod.</p>
      <p><b>In-game projections.</b> While games are being played, the page re-reads the clock, score and stats every few minutes. Each player's final score becomes the points he has already scored plus a simulation of the rest of the game: his pre-game projection (your uploaded file if you have one, otherwise the built-in one) times the share of the game left, nudged for game script (a team ahead of what the line expected runs more and throws less; a team behind does the opposite) and with a spread that shrinks as the clock runs down. A player with a stat line counts as active. Not modelled: return touchdowns, in-game injuries and weather. The game-script size is a judgement call; you can scale or switch it off on the Inputs tab.</p>
      <p><b>Portfolio leverage.</b> The same idea across every pod of a format at once. The portfolio simulation records, for each player and each outcome (sat, bust, middle, boom), the average number of your teams that advanced in those weeks. The swing is the boom number minus the bust number, scaled by his chance of playing, so it is in "teams advancing". It already includes your teams' overlap (one player on several teams moves all of them) and how often the rivals you are chasing also own him, which is why a player you own can still be a root-against.</p>
      <h3>Known limits</h3>
      <ul>
        <li>Injury information is a snapshot from Wednesday, Dec 16, 2026. Re-run <code>python data/fetch_data.py</code> and <code>python data/build_data.py</code> and rebuild after Friday's report and again at Sunday inactives, or just edit the Plays % in the Inputs tab.</li>
        <li>Player-level means are public-model projections: the simulator measures how risk compounds across a roster, not whether the projections are right.</li>
        <li>Weather, in-game injuries, and usage changes beyond the simple workload-sharing rule are not modelled beyond their effect on outcome spread.</li>
        <li>Late scratches or a rookie's role change are the largest sources of error for deep bench players with thin projections.</li>
      </ul>
      <h3>Sources</h3>
      <ul>
        <li><a href="https://api.sleeper.com" target="_blank" rel="noreferrer">Sleeper API</a> (RotoWire projections, player status)</li>
        <li><a href="https://propsims.com/articles/fantasy/2026-week-15-fantasy-rankings-ppr/" target="_blank" rel="noreferrer">PropSims Week 15 PPR rankings</a>, <a href="https://propsims.com/dfs/draftkings/" target="_blank" rel="noreferrer">DraftKings projections</a>, <a href="https://propsims.com/articles/fantasy/2026-week-15-fantasy-injury-fallout/" target="_blank" rel="noreferrer">injury report</a></li>
        <li><a href="https://dknetwork.draftkings.com/2026/12/15/nfl-injury-report-week-15/" target="_blank" rel="noreferrer">DK Network injury report, Week 15</a></li>
        <li><a href="https://www.foxsports.com/stories/nfl/2026-27-nfl-odds-week-15-lines-spreads-results-all-16-games" target="_blank" rel="noreferrer">Fox Sports Week 15 odds</a></li>
      </ul>
    </div>
  );
}
