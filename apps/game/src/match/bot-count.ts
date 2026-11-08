// The bots-per-player option of a URL match (T-159): `?bots=1|2` ports the original's lobby option
// `serverCmdSelectNumBotz` (`base/server/gamelobby.cs:168-183`). Both peers open the same URL (the host's share URL
// keeps the query, `room.ts::shareUrl`), as they already do for `seed`, so they start from one value; the original
// shares it by `commandToAll('NumBotzSelect', ...)` (`gamelobby.cs:182`).

/** `$Game::PlayersPerClient = 1` when the lobby opens (`gamelobby.cs:25`). */
export const DEFAULT_BOTS_PER_PLAYER = 1;

/**
 * Reads `?bots=`. Absent: the default 1. Otherwise the clamp of `serverCmdSelectNumBotz`: above 2 wraps to 1
 * (`gamelobby.cs:175-176`), below 1 wraps to 2 (`:178-179`); a fraction between 1 and 2 is kept by the script and its
 * `%i < $Game::PlayersPerClient` loops then run twice, so it reads as 2. `HYPOTHESIS`: text that is not a number reads
 * as 0 (the engine's string-to-number conversion), so it wraps to 2.
 */
export const parseBotsPerPlayer = (raw: null | string) => {
  if (raw === null) {
    return DEFAULT_BOTS_PER_PLAYER;
  }

  const parsed = Number.parseFloat(raw);
  const value = Number.isNaN(parsed) ? 0 : parsed;

  if (value > 2) {
    return 1;
  }

  return value > 1 || value < 1 ? 2 : 1;
};

let chosen = DEFAULT_BOTS_PER_PLAYER;

/** Records the lobby's choice before the match starts (the shell reads the URL once). */
export const chooseBotsPerPlayer = (value: number) => {
  chosen = value;
};

/** The recorded choice, which `hotSeatSetup` uses unless it is given a count. */
export const chosenBotsPerPlayer = () => chosen;
