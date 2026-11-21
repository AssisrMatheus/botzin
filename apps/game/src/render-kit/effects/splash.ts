// The water splash of a projectile entering or leaving water (T-150): the rings of the stock `Splash` object. Stock Torque
// `vendor/tge14/$HWNDPARENT/engine/game/fx/splash.cc` (`onAdd` `:318`, `processTick` `:463`, `advanceTime` `:490`,
// `updateColor` `:627`, `createRing` `:662`, `emitRings` `:708`, `updateRing` `:755`, `renderSegment` `:575`; read for how
// each field is used, no code copied; `HYPOTHESIS` that the binary's bodies equal stock, its `SplashData` field strings
// `ejectionAngle`, `ringLifetime` and `texWrap` exist):
//
// - the splash lives `lifetimeMS`; while alive it makes `ejectionFreq` rings per second and its two emitters emit at its
//   point; after that the rings live on for `ringLifetime`;
// - a ring is `numSegments + 1` points on a cone `ejectionAngle` degrees from the vertical, at `startRadius` from the centre,
//   each leaving at `velocity` along the cone; every point falls under `-9.8`, and once the splash is dead it is also
//   pushed by `acceleration` along its velocity;
// - each ring's colour comes from the `colors` and `times` keys over its life, its alpha rises over the first half of its
//   life and falls over the second; adjacent rings are joined by a textured strip (the texture's `s` runs `texWrap` times
//   round the ring, `t` is `texFactor * fract(elapsed)` of the splash when the ring was made), blended
//   `GL_SRC_ALPHA, GL_ONE`, without depth write or culling.
// Presentation only. This one is a CPU loop with a reason: the ring points integrate a stateful ballistic motion with a
// phase change when the splash dies, over at most `MAX_SPLASHES * MAX_RINGS * 17` points (about 400), written once per
// frame into preallocated buffers; `splash.test.ts` times a full pool.
import type { SplashBlock, Vector } from './effect-blocks.ts';

import { rippleEvents } from '../stack/features/liquids/ripple-events.ts';
import { hypot3 } from './hypot.ts';

/** The most splashes alive at once (a port-only pool rule). */
export const MAX_SPLASHES = 4;

/** The most rings of one splash alive at once: `ejectionFreq * (lifetime + ringLifetime)` rounded up, plus one. */
export const MAX_RINGS = 12;

/** The most points of a ring: `numSegments + 1`. */
export const MAX_POINTS = 16;

/** Floats of a ring: position and velocity of every point. */
const POINT_FLOATS = 6;

/** Gravity on a ring point (`updateRing`, `-9.8`). */
const GRAVITY = 9.8;

/** What the splash asks of its emitters: `emitParticles(pos, pos, (0, 0, 1), (0, 0, 0), ms)`. */
export type SplashHooks = {
  readonly begin: (emitter: string, point: Vector) => number;
  readonly emit: (
    emitter: string,
    slot: number,
    point: Vector,
    ms: number
  ) => void;
};

type Ring = {
  active: boolean;
  /** The datablock of the splash that made the ring (`MAX_POINTS` bounds its segments). */
  block: SplashBlock['data'];
  /** Colour at the ring's age, red, green, blue, alpha. */
  color: [number, number, number, number];
  elapsed: number;
  lifetime: number;
  points: Float32Array;
  v: number;
};

type Splash = {
  active: boolean;
  /** The splash's datablock (`mDataBlock`): a projectile's `WeaponSplash1` or a player's `PlayerSplash`. */
  block: SplashBlock['data'];
  currentMs: number;
  dead: boolean;
  elapsedSeconds: number;
  /** The emitter slots `hooks.begin` gave, one per datablock emitter (`mSplashEmitter[]`). */
  emitterSlots: number[];
  endingMs: number;
  position: Vector;
  rings: Ring[];
  /** Seconds since the last ring (`mTimeSinceLastRing`). */
  sinceRing: number;
  velocity: number;
};

/** Creates the splash pool for one datablock. */
export const createSplashes = ({
  block,
  hooks
}: {
  readonly block: SplashBlock['data'];
  readonly hooks: SplashHooks;
}) => {
  const count = block.numSegments + 1;
  const pool: Splash[] = Array.from({ length: MAX_SPLASHES }, () => ({
    active: false,
    block,
    currentMs: 0,
    dead: false,
    elapsedSeconds: 0,
    emitterSlots: [],
    endingMs: 0,
    position: [0, 0, 0],
    rings: Array.from({ length: MAX_RINGS }, () => ({
      active: false,
      block,
      color: [1, 1, 1, 1],
      elapsed: 0,
      lifetime: 1,
      points: new Float32Array(MAX_POINTS * POINT_FLOATS),
      v: 0
    })),
    sinceRing: 0,
    velocity: 0
  }));
  let tickMs = 0;

  /** `createRing` then `updateRing(ring, t)`: a ring made `lead` seconds ago. */
  const makeRing = (splash: Splash, lead: number) => {
    const ring = splash.rings.find((candidate) => !candidate.active);

    if (ring === undefined) {
      return;
    }

    const { block } = splash;
    const count = block.numSegments + 1;

    ring.active = true;
    ring.block = block;
    ring.elapsed = 0;
    ring.lifetime = block.ringLifetime;
    const first = block.colors[0];

    for (let channel = 0; channel < 4; channel += 1) {
      ring.color[channel] = first?.[channel] ?? 1;
    }
    ring.v = block.texFactor * (splash.elapsedSeconds % 1);

    const theta = (block.ejectionAngle * Math.PI) / 180;

    for (let index = 0; index < count; index += 1) {
      const phi = (index / count) * Math.PI * 2;
      // The axis (0, 0, 1) turned `theta` about x then `phi` about z: a cone point's direction.
      const flat = Math.sin(theta);
      const dx = -Math.sin(phi) * flat;
      const dy = Math.cos(phi) * flat;
      const dz = Math.cos(theta);
      // `startOffset`: the x axis turned by phi, scaled by startRadius.
      const sx = Math.cos(phi) * block.startRadius;
      const sy = Math.sin(phi) * block.startRadius;
      const at = index * POINT_FLOATS;

      ring.points[at] = splash.position[0] + sx;
      ring.points[at + 1] = splash.position[1] + sy;
      ring.points[at + 2] = splash.position[2];
      ring.points[at + 3] = dx * block.velocity;
      ring.points[at + 4] = dy * block.velocity;
      ring.points[at + 5] = dz * block.velocity;
    }

    stepRing(splash, ring, lead);
  };

  /** `updateRing`. */
  const stepRing = (splash: Splash, ring: Ring, dt: number) => {
    const { block } = splash;
    const count = block.numSegments + 1;

    for (let index = 0; index < count; index += 1) {
      const at = index * POINT_FLOATS;
      let vx = ring.points[at + 3] ?? 0;
      let vy = ring.points[at + 4] ?? 0;
      let vz = ring.points[at + 5] ?? 0;

      if (splash.dead) {
        const length = hypot3(vx, vy, vz);

        if (length > 0) {
          vx += (vx / length) * block.acceleration * dt;
          vy += (vy / length) * block.acceleration * dt;
          vz += (vz / length) * block.acceleration * dt;
        }
      }

      vz -= GRAVITY * dt;
      ring.points[at + 3] = vx;
      ring.points[at + 4] = vy;
      ring.points[at + 5] = vz;
      ring.points[at] = (ring.points[at] ?? 0) + vx * dt;
      ring.points[at + 1] = (ring.points[at + 1] ?? 0) + vy * dt;
      ring.points[at + 2] = (ring.points[at + 2] ?? 0) + vz * dt;
    }
  };

  /** `updateColor`: the ring's colour key at its age. */
  const colour = (ring: Ring) => {
    const { block } = ring;
    const t = ring.elapsed / ring.lifetime;

    for (let key = 1; key < block.times.length; key += 1) {
      const time = block.times[key] ?? 1;

      if (time >= t) {
        const before = block.times[key - 1] ?? 0;
        const part = (t - before) / (time - before);
        const a = block.colors[key - 1] ?? [1, 1, 1, 1];
        const b = block.colors[key] ?? [1, 1, 1, 1];

        for (let channel = 0; channel < 4; channel += 1) {
          ring.color[channel] =
            (a[channel] ?? 1) * (1 - part) + (b[channel] ?? 1) * part;
        }

        return;
      }
    }
  };

  /**
   * A splash begins at `position` (`Splash::setInitialState`, `onAdd`) with the datablock `data` (the pool's own when omitted;
   * a player's is `PlayerSplash`, T-184). A datablock of more than `MAX_POINTS - 1` segments is refused.
   */
  const spawn = (position: Vector, data: SplashBlock['data'] = block) => {
    if (data.numSegments + 1 > MAX_POINTS) {
      return false;
    }

    const splash = pool.find((candidate) => !candidate.active);

    if (splash === undefined) {
      return false;
    }
    // T-465: the Modern ripple field takes the splash's point (nothing reads the note in Classic).
    rippleEvents.note(position[0], position[1]);

    splash.active = true;
    splash.block = data;
    splash.dead = false;
    splash.currentMs = 0;
    splash.elapsedSeconds = 0;
    splash.endingMs = data.lifetimeMs;
    splash.position[0] = position[0];
    splash.position[1] = position[1];
    splash.position[2] = position[2];
    splash.sinceRing = 1 / data.ejectionFreq;
    splash.velocity = data.velocity;
    for (
      let ringAt = 0, ringCount = splash.rings.length;
      ringAt < ringCount;
      ringAt += 1
    ) {
      const ring = splash.rings[ringAt];

      if (ring === undefined) {
        continue;
      }

      ring.active = false;
    }
    splash.emitterSlots.length = data.emitters.length;
    for (let index = 0; index < data.emitters.length; index += 1) {
      splash.emitterSlots[index] = hooks.begin(
        data.emitters[index] ?? '',
        position
      );
    }

    return true;
  };

  /** `processTick` and `advanceTime` for `ms` milliseconds. */
  const advance = (ms: number) => {
    if (ms <= 0) {
      return;
    }

    const dt = ms / 1000;

    tickMs += ms;
    while (tickMs >= 32) {
      tickMs -= 32;
      for (
        let splashAt = 0, splashCount = pool.length;
        splashAt < splashCount;
        splashAt += 1
      ) {
        const splash = pool[splashAt];

        if (splash === undefined) {
          continue;
        }

        if (splash.active) {
          const { block } = splash;

          splash.currentMs += 32;
          splash.dead ||= splash.currentMs >= splash.endingMs;
          if (splash.currentMs >= splash.endingMs + block.ringLifetime * 1000) {
            splash.active = false;
          }
        }
      }
    }

    for (
      let splashAt = 0, splashCount = pool.length;
      splashAt < splashCount;
      splashAt += 1
    ) {
      const splash = pool[splashAt];

      if (splash === undefined) {
        continue;
      }

      if (!splash.active) {
        continue;
      }

      const { block } = splash;

      splash.elapsedSeconds += dt;
      splash.velocity += block.acceleration * dt;
      for (let index = 0; index < block.emitters.length; index += 1) {
        const slot = splash.emitterSlots[index] ?? -1;

        if (slot >= 0) {
          hooks.emit(block.emitters[index] ?? '', slot, splash.position, ms);
        }
      }

      for (
        let ringAt = 0, ringCount = splash.rings.length;
        ringAt < ringCount;
        ringAt += 1
      ) {
        const ring = splash.rings[ringAt];

        if (ring === undefined) {
          continue;
        }

        if (!ring.active) {
          continue;
        }

        ring.elapsed += dt;

        if (ring.elapsed >= ring.lifetime) {
          ring.active = false;
        } else {
          colour(ring);
          stepRing(splash, ring, dt);
        }
      }

      if (!splash.dead) {
        splash.sinceRing += dt;

        const fresh = Math.trunc(splash.sinceRing * block.ejectionFreq);

        splash.sinceRing -= fresh / block.ejectionFreq;
        for (let index = fresh - 1; index >= 0; index -= 1) {
          makeRing(splash, (index / fresh) * dt + splash.sinceRing);
        }
      }
    }
  };

  const ordered: (Ring | undefined)[] = Array.from(
    { length: MAX_RINGS },
    () => undefined
  );

  /** One vertex of a strip: ring point `index` of `ring` (`side` 0 is the strip's top, 1 its bottom). */
  const putVertex = (
    vertex: number,
    ring: Ring | undefined,
    side: number,
    index: number,
    top: Ring | undefined,
    bottom: Ring | undefined,
    positions: Float32Array,
    uvs: Float32Array,
    colours: Float32Array
  ) => {
    const at = vertex * 3;
    const block = ring?.block ?? top?.block;
    const count = (block?.numSegments ?? 0) + 1;

    if (
      block === undefined ||
      ring === undefined ||
      top === undefined ||
      bottom === undefined ||
      index > count
    ) {
      positions[at] = positions[at + 1] = positions[at + 2] = 0;
      colours.fill(0, vertex * 4, vertex * 4 + 4);

      return;
    }

    const point = (index % count) * POINT_FLOATS;
    const age = ring.elapsed / ring.lifetime;

    positions[at] = ring.points[point] ?? 0;
    positions[at + 1] = ring.points[point + 2] ?? 0;
    positions[at + 2] = -(ring.points[point + 1] ?? 0);
    colours[vertex * 4] = ring.color[0];
    colours[vertex * 4 + 1] = ring.color[1];
    colours[vertex * 4 + 2] = ring.color[2];
    colours[vertex * 4 + 3] = age < 0.5 ? age * 2 : 1 - age;
    uvs[vertex * 2] = (index / count) * block.texWrap;
    uvs[vertex * 2 + 1] = side === 0 ? top.v : bottom.v;
  };

  /**
   * Writes the strips into `positions` (x, y, z in scene axes), `uvs` and `colours`: for each splash, each adjacent pair of
   * live rings is `count + 1` pairs of vertices (the first point again closes the ring). Unused vertices collapse to the
   * origin. Returns the vertices written.
   */
  const write = (
    positions: Float32Array,
    uvs: Float32Array,
    colours: Float32Array
  ) => {
    let vertex = 0;

    for (
      let splashAt = 0, splashCount = pool.length;
      splashAt < splashCount;
      splashAt += 1
    ) {
      const splash = pool[splashAt];

      if (splash === undefined) {
        continue;
      }

      let found = 0;

      ordered.fill(undefined);
      if (splash.active) {
        for (
          let ringAt = 0, ringCount = splash.rings.length;
          ringAt < ringCount;
          ringAt += 1
        ) {
          const ring = splash.rings[ringAt];

          if (ring === undefined) {
            continue;
          }

          if (ring.active) {
            ordered[found] = ring;
            found += 1;
          }
        }
      }

      for (let segment = 0; segment < MAX_RINGS - 1; segment += 1) {
        const top = ordered[segment];
        const bottom = ordered[segment + 1];

        for (let index = 0; index <= MAX_POINTS; index += 1) {
          putVertex(
            vertex,
            top,
            0,
            index,
            top,
            bottom,
            positions,
            uvs,
            colours
          );
          putVertex(
            vertex + 1,
            bottom,
            1,
            index,
            top,
            bottom,
            positions,
            uvs,
            colours
          );
          vertex += 2;
        }
      }
    }

    return vertex;
  };

  /** How many splashes are live. */
  const live = () => pool.filter((splash) => splash.active).length;

  /** Ends every splash (a match restart). */
  const clear = () => {
    for (
      let splashAt = 0, splashCount = pool.length;
      splashAt < splashCount;
      splashAt += 1
    ) {
      const splash = pool[splashAt];

      if (splash === undefined) {
        continue;
      }

      splash.active = false;
    }
    tickMs = 0;
  };

  return {
    advance,
    clear,
    count,
    live,
    spawn,
    /** Vertices the strips take: every segment of every splash, `MAX_POINTS + 1` pairs each. */
    vertices: MAX_SPLASHES * (MAX_RINGS - 1) * (MAX_POINTS + 1) * 2,
    write
  };
};
