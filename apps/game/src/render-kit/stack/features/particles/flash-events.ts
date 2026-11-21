// The lightning strikes the Modern flash follows (T-465, time-of-day-weather.md 4.4): `renderer/lightning.ts` notes each
// strike it begins (its index and the wall clock), and the particle feature reads the last few to build the flash
// envelope. A strike's three bolts start within 0.25 s of it (`tge-lightning` `:664-685`); their exact `renderTime`s are
// drawn inside the Rust module, so the envelope takes three strokes at times hashed from the strike's index
// (HYPOTHESIS: the same spread, not the same draws). A fixed ring: nothing is allocated per strike. Presentation only.
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465

/** Strikes kept (5 a minute, each flash over within a second: one is live at a time). */
const RING = 4;

/** A hash of an integer to [0, 1). */
const unit = (value: number) => {
  let x = Math.imul(value ^ 0x9e3779b9, 0x85ebca6b) >>> 0;

  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;

  return (x ^ (x >>> 16)) / 4_294_967_296;
};

/** The ring of recent strikes (`begun` -1: empty). */
export const flashEvents = {
  count: 0,
  /**
   * Notes a strike that began at `seconds` (wall clock, `performance.now() / 1000`) and ends at the Torque point
   * `(x, y, z)` (the ground or the bot it hit).
   */
  note: (seconds: number, index: number, x = 0, y = 0, z = 0) => {
    const slot = flashEvents.recent[flashEvents.count % RING];

    flashEvents.count += 1;
    if (slot === undefined) return;
    slot.begun = seconds;
    // Scene axes: Torque (x, y, z) is (x, z, -y).
    slot.point[0] = x;
    slot.point[1] = z;
    slot.point[2] = -y;
    slot.renderTimes[0] = 0;
    slot.renderTimes[1] = unit(index * 3 + 1) * 0.25;
    slot.renderTimes[2] = unit(index * 3 + 2) * 0.25;
  },
  recent: Array.from({ length: RING }, () => ({
    begun: -1,
    /** The strike's end point, scene axes. */
    point: [0, 0, 0],
    renderTimes: [0, 0, 0]
  })),
  /** Forgets every strike (a new match). */
  reset: () => {
    for (const slot of flashEvents.recent) slot.begun = -1;
    flashEvents.count = 0;
  }
};
