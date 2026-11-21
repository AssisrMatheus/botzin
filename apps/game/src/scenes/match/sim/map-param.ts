// The map of a URL match (T-193): `?map=<stem>` names the mission the room plays, the port's `$Game::Mission.file`
// (`script:base/server/gamelobby.cs:3 "$Game::Mission = MissionList.getObject"`, loaded at `gamelobby.cs:371`). Both peers
// open the same URL (the host's share URL keeps the query, `room.ts::shareUrl`), as they do for `seed`, `bots` and
// `difficulty`, and the stem is the match setup's `mapId`, so the state hash covers it.
/** The map a match without `?map=` plays (the port's only map before T-189). */
export const DEFAULT_MAP_ID = 'world_1';

/**
 * Reads `?map=`. Absent, empty or not a plain stem (letters, digits, `_`) plays `world_1`. A stem the content pack does
 * not describe is refused when the match loads (`readMapEnvironment`), never replaced by another map.
 */
export const parseMapId = (raw: null | string) => {
  const stem = raw?.trim() ?? '';

  // Preserve the mission's canonical key in the setup, replay and published folder paths.
  if (stem.toLowerCase() === 'islands') return 'Islands';

  return /^\w+$/.test(stem) ? stem : DEFAULT_MAP_ID;
};
