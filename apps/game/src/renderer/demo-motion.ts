// The demo object's path. A stand-in for an actor that a snapshot will move (the simulation owns real motion,
// INV-STRUCTURE-005); a pure function of time, so the browser test can set the clock and know the answer.

/** Seconds per lap. */
export const LAP_SECONDS = 8;

/** Orbit centre and radius, in three.js world units (Torque units: one grid square is 8). */
export const ORBIT = { radius: 450, x: 0, z: -200 } as const;

/** Where the object is at `seconds` of scene time, on a circle at height `y`. */
export const positionAt = (seconds: number, y: number) => {
  const angle = (seconds / LAP_SECONDS) * Math.PI * 2;

  return [
    ORBIT.x + Math.cos(angle) * ORBIT.radius,
    y,
    ORBIT.z + Math.sin(angle) * ORBIT.radius
  ] as const;
};

/** How many whole laps have finished at `seconds`. */
export const lapAt = (seconds: number) => Math.floor(seconds / LAP_SECONDS);
