// The Classic HUD's text rules, shared by its markup (`PureClassicHud`) and by the container's "did anything it shows
// change" test (`hud-same.ts`), so the two cannot drift apart (T-158).

/** Radians to degrees with one decimal and the degree sign (`GuiAngleHud` text, `HYPOTHESIS` on the unit). */
export const degrees = (radians: number) =>
  `${((radians * 180) / Math.PI).toFixed(1)}°`;

/** The turn clock's text: whole seconds left (`GuiClockHud` `format = "SS"`, `HYPOTHESIS` on rounding up). */
export const clockSeconds = (milliseconds: null | number) =>
  String(milliseconds === null ? 0 : Math.ceil(milliseconds / 1000));

/**
 * The wind speed text: `mCeil(%ST * $SpeedUnit[$pref::speedUnit, factor] * 2.0)` with the default unit KM/H, factor 3.6
 * (`script:base/client/game.cs:52 "WindSpeed.setValue(mCeil(%ST * $SpeedUnit[$pref::speedUnit, factor] * 2.0))"`,
 * `:43-44`).
 */
export const windSpeedText = (speed: number) =>
  String(Math.ceil(speed * 3.6 * 2));

/**
 * `MountedName`'s text: the mounted weapon's item `description` (`script:base/client/playGui.cs:89`), registered from
 * `$Str::ItemDesc_<class>` (`script:base/main.cs:636` for SingleCannon); the string is `lang/en-us.lng:15`
 * (`ItemDesc_SingleCannon=G1 SINGLE CANNON`, the same in `pt-br.lng`). Only the weapons the port has are listed.
 */
const WEAPON_DESCRIPTIONS: Readonly<Record<string, string>> = {
  SingleCannon: 'G1 SINGLE CANNON'
};

/** The weapon's description, or the empty string for a weapon not listed. */
export const weaponName = (weapon: null | string) =>
  weapon === null ? '' : (WEAPON_DESCRIPTIONS[weapon] ?? '');

/** True while `MountedName` is visible: before the hide time set when the weapon was mounted (`playGui.cs:90-92`). */
export const mountedNameVisible = (
  simMs: number,
  untilMs: number | undefined
) => untilMs !== undefined && simMs < untilMs;
