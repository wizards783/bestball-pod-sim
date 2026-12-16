// Turns the engine's per-player bin statistics into "swing" numbers for one target team.
export function swings(levArr, playersById) {
  return levArr.map((e) => {
    const p = playersById.get(e.id);
    const pOut = e.cnt[0];
    const playMass = e.cnt[1] + e.cnt[2] + e.cnt[3];
    let pPlay = null;
    if (playMass > 0 && e.p2[1] !== null && e.p2[2] !== null && e.p2[3] !== null) {
      pPlay = (e.cnt[1] * e.p2[1] + e.cnt[2] * e.p2[2] + e.cnt[3] * e.p2[3]) / playMass;
    }
    const boomBust = e.p2[3] !== null && e.p2[1] !== null ? e.p2[3] - e.p2[1] : null; // boom third minus bust third
    const avail = e.p2[0] !== null && pPlay !== null && pOut > 0.02 ? pPlay - e.p2[0] : null; // plays vs sits
    return { ...e, p, pOut, boomBust, avail, owners: p ? p.ownedBy : [] };
  });
}
