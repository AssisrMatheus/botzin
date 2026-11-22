import type { Preferences, TeamSize } from '@botzin/transport/lobby';

/** An intact party, ordered by enqueue time. */
export type Ticket = { members: string[]; prefs: Preferences };
type Teams = [string[], string[]];

/** Packs whole parties using at most sixteen possible pairs of free team capacities. */
export const packTeams = (
  parties: readonly { members: readonly string[] }[],
  size: TeamSize,
  requireEvery: boolean
) => {
  let byCounts = new Map<string, Teams>([['0,0', [[], []]]]);
  for (const { members } of parties) {
    const next = requireEvery ? new Map<string, Teams>() : new Map(byCounts);
    for (const teams of byCounts.values()) {
      for (const side of [0, 1] as const) {
        if (teams[side].length + members.length > size) continue;
        const placed: Teams = [[...teams[0]], [...teams[1]]];
        placed[side].push(...members);
        const key = placed.map((team) => team.length).join(',');
        if (!next.has(key)) next.set(key, placed);
      }
    }
    byCounts = next;
  }
  return byCounts;
};

/** Finds two full teams on a map and mode all parties accept. */
export const findMatch = (tickets: readonly Ticket[], newest: Preferences) => {
  for (const size of newest.modes) {
    for (const map of newest.maps) {
      const eligible = tickets.filter(
        (t) => t.prefs.modes.includes(size) && t.prefs.maps.includes(map)
      );
      const teams = packTeams(eligible, size, false).get(
        [size, size].join(',')
      );
      if (teams) return { map, size, teams };
    }
  }
  return null;
};
