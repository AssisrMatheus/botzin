// The animation clock the water, the distortion and the sky-object clips read (`water.ts`, `environment.ts`). Under
// `clock=manual` the page's wall clock must not reach it: it is the time the match was fed, so a held camera at the
// same fed time draws the same wave and distortion phase (T-105; the original reads `Sim::getCurrentTime()`,
// `vendor/tge14/$HWNDPARENT/engine/terrain/fluid.h:74`, which a capture cannot hold).

/** Seconds the animation clock shows: the fed match time when the clock is manual, else the frame's wall time. */
export const animationSeconds = ({
  fedMs,
  manualClock,
  wallMs
}: {
  /** Milliseconds fed to the match driver so far. */
  readonly fedMs: number;
  readonly manualClock: boolean;
  /** The animation frame's timestamp in milliseconds. */
  readonly wallMs: number;
}) => (manualClock ? fedMs : wallMs) / 1000;
