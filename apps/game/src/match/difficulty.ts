// The difficulty of a URL match (T-156): `?difficulty=novice|advanced|pro` picks the original's room, which the match
// setup carries as `$Server::MissionType` 1, 2 or 3. In the original the room is chosen by the main-menu button that
// opens the server list (`openServerList(1|2|3)`, `base/client/ui/mainMenuGui.gui:30,47,64`; the labels NOVICE, ADVANCED and
// PRO are in the button bitmaps `b07`, `b08`, `b09`) and the host's `$Server::MissionType` is that number
// (`base/main.cs:436-438`). Both peers open the same URL (the host's share URL keeps the query, `room.ts::shareUrl`), as
// they already do for `seed` and `bots`, so they start from one value; the value is part of the match setup and of its hash.

/** The rooms of the original, in the order of their mission types. */
export const DIFFICULTIES = ['novice', 'advanced', 'pro'] as const;

/** One of the original's rooms. */
export type Difficulty = (typeof DIFFICULTIES)[number];

/** The room a match without `?difficulty=` plays in (the owner's choice, 2026-11-07: the original's `"Any"` has no room). */
export const DEFAULT_DIFFICULTY: Difficulty = 'novice';

/** The labels the original's rooms carry on screen. */
const LABELS: Readonly<Record<Difficulty, string>> = {
  advanced: 'ADVANCED',
  novice: 'NOVICE',
  pro: 'PRO'
};

/** The on-screen label of a room (`NOVICE`, `ADVANCED`, `PRO`). */
export const difficultyLabel = (difficulty: Difficulty) => LABELS[difficulty];

/** `$Server::MissionType` of a room: 1, 2 or 3 (`mainMenuGui.gui:30,47,64`). */
export const missionTypeOf = (difficulty: Difficulty) =>
  DIFFICULTIES.indexOf(difficulty) + 1;

/**
 * Reads `?difficulty=`. Absent gives NOVICE. The names match without regard to case. `HYPOTHESIS`: a value that names no
 * room is read as absent (the original has no such value; the menu offers three buttons), so it plays NOVICE as well.
 */
export const parseDifficulty = (raw: null | string): Difficulty => {
  const name = raw?.trim().toLowerCase();

  return (
    DIFFICULTIES.find((candidate) => candidate === name) ?? DEFAULT_DIFFICULTY
  );
};

let chosen: Difficulty = DEFAULT_DIFFICULTY;

/** Records the room before the match starts (the shell reads the URL once). */
export const chooseDifficulty = (difficulty: Difficulty) => {
  chosen = difficulty;
};

/** The recorded room, which `hotSeatSetup` uses unless it is given a mission type. */
export const chosenMissionType = () => missionTypeOf(chosen);

/** The recorded room's name. */
export const chosenDifficulty = () => chosen;
