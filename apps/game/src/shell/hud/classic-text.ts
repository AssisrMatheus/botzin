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
