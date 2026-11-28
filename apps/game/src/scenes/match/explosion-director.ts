import type { Vector } from '../../render-kit/effects/effect-blocks.ts';
import type { Random } from '../../render-kit/effects/random.ts';
// The rules of the client's `Explosion` object, over the datablocks of `datablocks.ts` (T-150). Stock Torque
// `vendor/tge14/$HWNDPARENT/engine/game/fx/explosion.cc` (read for how each field is used, no code copied; the binary's
// `Explosion` has the same field table, `bin:` file offset of `shakeCamera` strings checked, `HYPOTHESIS` that the bodies
// equal stock):
//
// - `onAdd` (`:655`): the delay and the lifetime are drawn with their variances, a non-zero `offset` moves the explosion
//   along a random direction, a shake is started when the control object is within `camShakeRadius`, and an explosion
//   with no delay explodes at once.
// - `explode` (`:1065`): launches debris, spawns the sub-explosions, starts the shape (its lifetime becomes the shape
//   sequence's duration over `playSpeed`), plays the sound, bursts `particleEmitter` (`particleDensity * fade` particles
//   in a hemisphere of `particleRadius`) and creates every `emitter[i]`.
// - `processTick` (`:942`, every 32 ms): the age grows, the explosion ends at its lifetime, a delayed one explodes when
//   the age passes its delay. `advanceTime` (`:953`, every frame): every emitter emits at the explosion's point along its
//   normal for the frame's whole milliseconds.
// - `registerLights` (`:924`): the light's radius and colour go linearly from start to end over the age.
// - `setCurrentScale` (`:824`): the shape's scale follows `sizes` over `times`.
//
// Presentation only (INV-STRUCTURE-005): the director holds no game rule; the simulation's `Explosion` event only says
// where, with which normal. Nothing here allocates per frame: the instances are a fixed pool of preallocated vectors.
import type { ExplosionBlock } from './data/datablocks.ts';

import { hypotInto } from '../../render-kit/effects/hypot.ts';

/** A vector. */
export type { Vector };

/** `ExplosionData::EC_NUM_EMITTERS` (`explosion.h`): the most emitters an explosion creates. */
export const MAX_EMITTERS = 8;

/** The object tick (`TickMs`, 32 ms). */
export const TICK_MS = 32;

/** What the director asks of the world. Every call is allocation-free. */
export type Hooks = {
  /** Creates a new emitter of the datablock and returns its slot, or -1 when it has none. */
  readonly begin: (emitter: string) => number;
  /** `Explosion::explode`'s burst: `count` particles of `emitter` at once (`particleEmitter`). */
  readonly burst: (
    emitter: string,
    center: Vector,
    normal: Vector,
    radius: number,
    count: number
  ) => void;
  /** `Debris` created by `launchDebris`. */
  readonly debris: (name: string, position: Vector, velocity: Vector) => void;
  /** `emitParticles(pos, pos, normal, (0, 0, 0), ms)` of a running emitter. */
  readonly emit: (
    emitter: string,
    slot: number,
    point: Vector,
    normal: Vector,
    ms: number
  ) => void;
  /** The shake the explosion asks the camera for (`CameraShake`), when the control object is in range. */
  readonly shake: (
    block: ExplosionBlock['data']['shake'],
    position: Vector
  ) => void;
};

/** What a visitor sees of a live explosion. */
export type Visible = {
  readonly animationSeconds: number;
  readonly block: ExplosionBlock['data'];
  readonly currentMs: number;
  readonly endingMs: number;
  readonly exploded: boolean;
  readonly hasShape: boolean;
  readonly index: number;
  readonly normal: Vector;
  readonly position: Vector;
};

/** One live explosion. */
type Instance = {
  active: boolean;
  /** The shape's `Explosion` animation clock in seconds (0 until it explodes). */
  animationSeconds: number;
  block: ExplosionBlock['data'] | undefined;
  currentMs: number;
  delayMs: number;
  endingMs: number;
  /** `mActive`: it has exploded. */
  exploded: boolean;
  fade: number;
  hasShape: boolean;
  name: string;
  normal: Vector;
  position: Vector;
  slots: number[];
};

/** The result cell of `hypotInto`: a double returned by a call that is not inlined is boxed (T-328). */
const lengthCell = new Float64Array(1);

/** Normalises a vector in place; a zero vector is left as it is (`Point3F::normalize`). */
const normalise = (v: Vector) => {
  hypotInto(v, lengthCell);

  const length = lengthCell[0] ?? 0;

  if (length > 0) {
    v[0] /= length;
    v[1] /= length;
    v[2] /= length;
  }
};

/** `MathUtils::createOrientFromDir` (`mathUtils.cc:18`): the matrix columns `i`, `j = direction`, `k`. */
export const orientFromDirection = (
  direction: Vector,
  i: Vector,
  k: Vector
) => {
  // i = j x (0, 0, 1)
  i[0] = direction[1];
  i[1] = -direction[0];
  i[2] = 0;

  hypotInto(i, lengthCell);
  if (lengthCell[0] === 0) {
    i[0] = 0;
    i[1] = -1;
    i[2] = 0;
  }

  normalise(i);
  // k = i x j
  k[0] = i[1] * direction[2] - i[2] * direction[1];
  k[1] = i[2] * direction[0] - i[0] * direction[2];
  k[2] = i[0] * direction[1] - i[1] * direction[0];
};

/** Rotates `v` about the unit `axis` by `angle` (Rodrigues; the stock `AngAxisF::setMatrix` rotation). */
export const rotateAbout = (
  v: Vector,
  axis: Vector,
  angle: number,
  out: Vector
) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dot = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
  const cx = axis[1] * v[2] - axis[2] * v[1];
  const cy = axis[2] * v[0] - axis[0] * v[2];
  const cz = axis[0] * v[1] - axis[1] * v[0];

  out[0] = v[0] * cos + cx * sin + axis[0] * dot * (1 - cos);
  out[1] = v[1] * cos + cy * sin + axis[1] * dot * (1 - cos);
  out[2] = v[2] * cos + cz * sin + axis[2] * dot * (1 - cos);
};

const RAD = Math.PI / 180;

/**
 * Creates the director over `blocks` (explosion name to datablock), a generator, the hooks, the shape durations
 * (`explosionShape` file to the `ambient` sequence's seconds; a shape missing from it draws nothing and the explosion keeps
 * its `lifetimeMS`) and a pool of `capacity` explosions.
 */
export const createExplosionDirector = ({
  blocks,
  capacity,
  durations,
  hooks,
  random
}: {
  readonly blocks: Readonly<
    Record<string, { readonly data: ExplosionBlock['data'] }>
  >;
  readonly capacity: number;
  readonly durations: Readonly<Record<string, number>>;
  readonly hooks: Hooks;
  readonly random: Random;
}) => {
  const pool: Instance[] = Array.from({ length: capacity }, () => ({
    active: false,
    animationSeconds: 0,
    block: undefined,
    currentMs: 0,
    delayMs: 0,
    endingMs: 0,
    exploded: false,
    fade: 1,
    hasShape: false,
    name: '',
    normal: [0, 0, 1],
    position: [0, 0, 0],
    slots: Array.from({ length: MAX_EMITTERS }, () => -1)
  }));
  // Scratch vectors, so no step allocates.
  const axisX: Vector = [0, 0, 0];
  const axisK: Vector = [0, 0, 0];
  const direction: Vector = [0, 0, 0];
  const velocity: Vector = [0, 0, 0];
  const start: Vector = [0, 0, 0];
  /** The one record `visit` hands out, rewritten per explosion (a visitor must not keep it). */
  const seen: Omit<{ -readonly [K in keyof Visible]: Visible[K] }, 'block'> & {
    block: undefined | Visible['block'];
  } = {
    animationSeconds: 0,
    block: undefined,
    currentMs: 0,
    endingMs: 0,
    exploded: false,
    hasShape: false,
    index: 0,
    normal: [0, 0, 1],
    position: [0, 0, 0]
  };
  const thetaAxis: Vector = [0, 0, 0];
  const turned: Vector = [0, 0, 0];
  const offset: Vector = [0, 0, 0];
  let tickMs = 0;
  let spawned = 0;

  /** `MathUtils::randomDir(axis, thetaMin, thetaMax, phiMin, phiMax)` (`mathUtils.cc:47`), written into `out`. */
  const randomDirection = (
    axis: Vector,
    thetaMin: number,
    thetaMax: number,
    phiMin: number,
    phiMax: number,
    out: Vector
  ) => {
    orientFromDirection(axis, axisX, axisK);
    thetaAxis[0] = axisX[0];
    thetaAxis[1] = axisX[1];
    thetaAxis[2] = axisX[2];

    const theta = (thetaMax - thetaMin) * random.randF() + thetaMin;
    const phi = (phiMax - phiMin) * random.randF() + phiMin;

    rotateAbout(axis, thetaAxis, theta * RAD, turned);
    rotateAbout(turned, axis, phi * RAD, out);
  };

  /** `Explosion::launchDebris` (`:987`). */
  const launchDebris = (instance: Instance, block: ExplosionBlock['data']) => {
    if (block.debris === null) {
      return;
    }

    start[0] = instance.position[0];
    start[1] = instance.position[1];
    start[2] = instance.position[2] + 0.5;

    const count =
      block.debrisNum +
      random.randIn(-block.debrisNumVariance, block.debrisNumVariance);

    for (let index = 0; index < count; index += 1) {
      randomDirection(
        instance.normal,
        block.debrisThetaMin,
        block.debrisThetaMax,
        block.debrisPhiMin,
        block.debrisPhiMax,
        direction
      );

      const speed =
        block.debrisVelocity +
        block.debrisVelocityVariance * random.randRange(-1, 1);

      velocity[0] = direction[0] * speed;
      velocity[1] = direction[1] * speed;
      velocity[2] = direction[2] * speed;
      hooks.debris(block.debris, start, velocity);
    }
  };

  /** `Explosion::explode` (`:1065`). */
  const explode = (instance: Instance, block: ExplosionBlock['data']) => {
    instance.exploded = true;
    launchDebris(instance, block);

    for (
      let nameAt = 0, nameCount = block.subExplosions.length;
      nameAt < nameCount;
      nameAt += 1
    ) {
      const name = block.subExplosions[nameAt];

      if (name === undefined) {
        continue;
      }

      spawn(name, instance.position, instance.normal, 1);
    }

    const duration =
      block.explosionShape === null
        ? undefined
        : durations[block.explosionShape];

    if (duration !== undefined) {
      instance.hasShape = true;
      instance.currentMs = 0;
      instance.animationSeconds = 0;
      // `U32(getScaledDuration() * 1000)`: the duration over the play speed, truncated.
      instance.endingMs = Math.trunc((duration / block.playSpeed) * 1000);
    }

    if (block.particleEmitter !== null) {
      hooks.burst(
        block.particleEmitter,
        instance.position,
        instance.normal,
        block.particleRadius,
        Math.trunc(block.particleDensity * instance.fade)
      );
    }

    for (
      let index = 0;
      index < block.emitters.length && index < MAX_EMITTERS;
      index += 1
    ) {
      instance.slots[index] = hooks.begin(block.emitters[index] ?? '');
    }
  };

  /** `new Explosion` with `setInitialState` and `onAdd` (`:655`); `fade` is 1 except for a faded shot. */
  const spawn = (
    name: string,
    position: Vector,
    normal: Vector,
    fade: number
  ) => {
    const entry = blocks[name];
    const slot = pool.find((candidate) => !candidate.active);

    if (entry === undefined || slot === undefined) {
      return false;
    }

    const block = entry.data;

    slot.active = true;
    slot.block = block;
    slot.name = name;
    slot.exploded = false;
    slot.hasShape = false;
    slot.fade = fade;
    slot.currentMs = 0;
    slot.animationSeconds = 0;
    slot.position[0] = position[0];
    slot.position[1] = position[1];
    slot.position[2] = position[2];
    slot.normal[0] = normal[0];
    slot.normal[1] = normal[1];
    slot.normal[2] = normal[2];
    slot.slots.fill(-1);
    slot.delayMs =
      block.delayMs +
      random.randIn(-block.delayVarianceMs, block.delayVarianceMs);
    slot.endingMs =
      block.lifetimeMs +
      random.randIn(-block.lifetimeVarianceMs, block.lifetimeVarianceMs);
    spawned += 1;

    if (Math.abs(block.offset) > 0.001) {
      // The stock draw: x and z in -1..1, y in 0..1, normalised, scaled by `offset`, in the explosion's own frame.
      offset[0] = random.randRange(-1, 1);
      offset[1] = random.randRange(0, 1);
      offset[2] = random.randRange(-1, 1);
      normalise(offset);
      orientFromDirection(slot.normal, axisX, axisK);

      const length = block.offset;

      for (let axis = 0; axis < 3; axis += 1) {
        slot.position[axis] =
          (slot.position[axis] ?? 0) +
          length *
            ((axisX[axis] ?? 0) * offset[0] +
              (slot.normal[axis] ?? 0) * offset[1] +
              (axisK[axis] ?? 0) * offset[2]);
      }
    }

    if (block.shake.enabled) {
      hooks.shake(block.shake, slot.position);
    }

    if (slot.delayMs === 0) {
      explode(slot, block);
    }

    return true;
  };

  /** `processTick` of every explosion (`:942`). */
  const processTick = () => {
    for (
      let instanceAt = 0, instanceCount = pool.length;
      instanceAt < instanceCount;
      instanceAt += 1
    ) {
      const instance = pool[instanceAt];

      if (instance === undefined) {
        continue;
      }

      if (!instance.active || instance.block === undefined) {
        continue;
      }

      instance.currentMs += TICK_MS;

      if (instance.currentMs >= instance.endingMs) {
        instance.active = false;
        continue;
      }

      if (instance.currentMs > instance.delayMs && !instance.exploded) {
        explode(instance, instance.block);
      }
    }
  };

  /** `advanceTime` of every explosion (`:953`): `ms` whole milliseconds of emission and shape animation. */
  const advance = (ms: number) => {
    if (ms <= 0) {
      return;
    }

    tickMs += ms;

    while (tickMs >= TICK_MS) {
      tickMs -= TICK_MS;
      processTick();
    }

    for (
      let instanceAt = 0, instanceCount = pool.length;
      instanceAt < instanceCount;
      instanceAt += 1
    ) {
      const instance = pool[instanceAt];

      if (instance === undefined) {
        continue;
      }

      if (
        !instance.active ||
        !instance.exploded ||
        instance.block === undefined
      ) {
        continue;
      }

      instance.animationSeconds += (ms / 1000) * instance.block.playSpeed;

      const { emitters } = instance.block;

      for (let index = 0; index < emitters.length; index += 1) {
        const slot = instance.slots[index] ?? -1;

        if (slot >= 0) {
          hooks.emit(
            emitters[index] ?? '',
            slot,
            instance.position,
            instance.normal,
            ms
          );
        }
      }
    }
  };

  /** Calls `visit` for every live explosion. */
  const visit = (visitor: (explosion: Visible) => void) => {
    for (let index = 0; index < pool.length; index += 1) {
      const instance = pool[index];

      if (instance !== undefined && instance.active && instance.block) {
        seen.animationSeconds = instance.animationSeconds;
        seen.block = instance.block;
        seen.currentMs = instance.currentMs;
        seen.endingMs = instance.endingMs;
        seen.exploded = instance.exploded;
        seen.hasShape = instance.hasShape;
        seen.index = index;
        seen.normal = instance.normal;
        seen.position = instance.position;
        visitor(seen as Visible);
      }
    }
  };

  /** Ends every explosion and resets the counter (a match restart or warm-up stage teardown, T-504). */
  const clear = () => {
    for (
      let instanceAt = 0, instanceCount = pool.length;
      instanceAt < instanceCount;
      instanceAt += 1
    ) {
      const instance = pool[instanceAt];

      if (instance === undefined) {
        continue;
      }

      instance.active = false;
    }

    tickMs = 0;
    spawned = 0;
  };

  /** How many explosions were created, for the tests and the Inspector. */
  const created = () => spawned;
  /** How many are live. */
  const live = () => pool.filter((instance) => instance.active).length;

  return { advance, clear, created, live, randomDirection, spawn, visit };
};

/** `setCurrentScale` (`explosion.cc:824`): the shape's scale at age `currentMs` of `endingMs`, written into `out`. */
export const explosionScale = (
  block: ExplosionBlock['data'],
  currentMs: number,
  endingMs: number,
  out: Vector
) => {
  const t = currentMs / endingMs;

  for (let key = 1; key < block.times.length; key += 1) {
    const time = block.times[key] ?? 1;

    if (time >= t) {
      const before = block.times[key - 1] ?? 0;
      const part = (t - before) / (time - before);
      const a = block.sizes[key - 1] ?? [1, 1, 1];
      const b = block.sizes[key] ?? [1, 1, 1];

      for (let axis = 0; axis < 3; axis += 1) {
        out[axis] = (a[axis] ?? 1) * (1 - part) + (b[axis] ?? 1) * part;
      }

      return out;
    }
  }

  out[0] = out[1] = out[2] = 1;

  return out;
};
