// The water splashes the Modern ripple field takes (T-465 at the merge with T-461): a splash spawned by the effects
// (`render-kit/effects/splash.ts`: a projectile crossing the surface, a bot entering the water) notes its point here, and
// the pipeline hands the frame's notes to `pipeline.liquids.stamp` before the liquids' compute. Without a Modern ripple
// field the stamp refuses and the notes are dropped, so Classic draws exactly as before. A fixed ring: nothing is
// allocated per splash. Presentation only.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461

/** Splashes kept between two frames (a full ring drops the oldest). */
const RING = 16;

/** The splash ring and its drain. */
export const rippleEvents = {
  count: 0,
  /** Hands every note to `stamp` (a splash's ring: 1 m, strength 0.4, look values) and forgets them. */
  drain: (
    stamp: (x: number, z: number, radius: number, strength: number) => boolean
  ) => {
    const taken = Math.min(rippleEvents.count, RING);

    for (let index = 0; index < taken; index += 1) {
      stamp(
        rippleEvents.points[index * 2] ?? 0,
        rippleEvents.points[index * 2 + 1] ?? 0,
        1,
        0.4
      );
    }

    rippleEvents.count = 0;
  },
  /** Notes a splash at the Torque point `(x, y)` (scene `(x, -y)` on the water plane). */
  note: (x: number, y: number) => {
    const at = (rippleEvents.count % RING) * 2;

    rippleEvents.points[at] = x;
    rippleEvents.points[at + 1] = -y;
    rippleEvents.count += 1;
  },
  /** Scene x and z of each note. */
  points: new Float32Array(RING * 2)
};
