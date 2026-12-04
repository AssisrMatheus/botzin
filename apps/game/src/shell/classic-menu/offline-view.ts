/** The map a solo match plays: `world_1` when the release has it (the default match map), else its first map. */
export const soloMap = (maps: readonly string[]) =>
  maps.includes('world_1') ? 'world_1' : maps[0];
