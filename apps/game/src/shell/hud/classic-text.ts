// The Classic HUD's text rules, shared by its markup (`PureClassicHud`) and by the container's "did anything it shows
// change" test (`hud-same.ts`), so the two cannot drift apart (T-158).

/** Radians to degrees with one decimal and the degree sign (`GuiAngleHud` text, `HYPOTHESIS` on the unit). */
export const degrees = (radians: number) =>
  `${((radians * 180) / Math.PI).toFixed(1)}°`;

/** The turn clock's text: whole seconds left (`GuiClockHud` `format = "SS"`, `HYPOTHESIS` on rounding up). */
export const clockSeconds = (milliseconds: null | number) =>
  String(milliseconds === null ? 0 : Math.ceil(milliseconds / 1000));
