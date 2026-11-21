// The weapons a dev match equips (T-213): `?items=AssaultRifle,SingleCannon` names the items every bot is given, in equip
// order, which is the tray's slot order (`script:base/server/game.cs:679-685`, `packages/sim/src/tray.rs`). It is a lobby
// choice (`itemsEnabled`), not a rule: the simulation validates each key against the content
// (`SimError::UnknownWeapon`). The match exists only in dev builds, so this choice does too.

/** The items a match without `?items=` equips (`hotSeatSetup` before T-213). */
export const DEFAULT_ITEMS: readonly string[] = ['SingleCannon'];

/** Reads `?items=`: comma-separated keys of letters and digits; absent or unusable gives the default. */
export const parseItems = (
  raw: null | string,
  difficulty?: string
): readonly string[] => {
  const keys = (raw ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter((key) => /^[A-Za-z0-9]+$/.test(key));

  if (keys.length > 0) return keys;
  // First and free G2 weapon in the registry (base/main.cs:654).
  return difficulty === 'g2' ? ['AssaultPistol'] : DEFAULT_ITEMS;
};
