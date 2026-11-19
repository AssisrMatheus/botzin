// spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
import type { SplashBlock } from './data/datablocks.ts';
import type { TriggerSlot } from './trigger-queue.ts';

/** The trigger queue as the starts use it (the scene-owned one, `trigger-queue.ts`). */
export type StartQueue = {
  readonly drain: () => void;
  readonly push: (
    kind: number,
    index: number,
    x: number,
    y: number,
    z: number,
    a: number,
    b: number,
    c: number
  ) => void;
  readonly reserve: () => TriggerSlot | undefined;
};
type Vec = readonly [number, number, number];

/** A vector the kits read in place. */
type Vector = [number, number, number];

/**
 * The write side and the start side of the cannon's effect triggers (kinds 2 to 5 of the scene's effect queue): an explosion, a
 * projectile or player splash and a projectile emitter's begin. A write with no queue bound starts at once (the direct path);
 * with one it is written in place, and a splash, an emitter begin and a debris explosion drain at their write so they start
 * before the emission that follows them, as the original's order draws the shared random sequence.
 */
export const createEffectStarts = ({
  begin,
  director,
  emitterNames,
  explosionNames,
  playerSplash,
  splashes
}: {
  /** A fresh emitter of `name`: its slot, or -1. */
  readonly begin: (name: string) => number;
  readonly director: {
    readonly spawn: (
      name: string,
      position: Vector,
      normal: Vector,
      scale: number
    ) => unknown;
  };
  readonly emitterNames: readonly string[];
  readonly explosionNames: readonly string[];
  /** The datablock of a bot's water splash; a projectile's splash passes `undefined` to the kit. */
  readonly playerSplash: SplashBlock['data'];
  readonly splashes: {
    readonly spawn: (position: Vector, data?: SplashBlock['data']) => unknown;
  };
}) => {
  const explosionIndices = new Map(
    explosionNames.map((name, index) => [name, index])
  );
  const emitterIndices = new Map(
    emitterNames.map((name, index) => [name, index])
  );
  const UP: Vec = [0, 0, 1];
  let queue: StartQueue | undefined;
  let begunSlot = -1;
  // NOTE: started as doubles, so the arrays are already of the double elements kind and a trigger's first non-integer write
  // allocates no transition (the allocation gate's warm-up).
  const triggerPoint: Vector = [0.5, 0.5, 0.5];
  const triggerNormal: Vector = [0.5, 0.5, 0.5];

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  /** Records an explosion with its resolved datablock and copies its vectors. */
  const queueExplosion = (name: string, position: Vec, normal: Vec) => {
    if (queue === undefined) {
      director.spawn(name, position as Vector, normal as Vector, 1);
      return;
    }
    const slot = queue.reserve();
    if (slot === undefined) return;
    slot.kind = 2;
    slot.index = explosionIndices.get(name) ?? -1;
    slot.x = position[0];
    slot.y = position[1];
    slot.z = position[2];
    slot.a = normal[0];
    slot.b = normal[1];
    slot.c = normal[2];
  };

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  /** Starts a splash before the next particle emission, preserving its random sequence. */
  const queueSplash = (position: Vec, player = false) => {
    if (queue === undefined) {
      splashes.spawn(position as Vector, player ? playerSplash : undefined);
      return;
    }
    const slot = queue.reserve();
    if (slot !== undefined) {
      slot.kind = player ? 4 : 3;
      slot.index = 0;
      slot.x = position[0];
      slot.y = position[1];
      slot.z = position[2];
      slot.a = 0;
      slot.b = 0;
      slot.c = 0;
    }
    queue.drain();
  };

  /** Starts one copied effect trigger from the scene's queue. */
  const startTrigger = (slot: TriggerSlot) => {
    triggerPoint[0] = slot.x;
    triggerPoint[1] = slot.y;
    triggerPoint[2] = slot.z;
    if (slot.kind === 2) {
      const name = explosionNames[slot.index];
      if (name === undefined) return;
      triggerNormal[0] = slot.a;
      triggerNormal[1] = slot.b;
      triggerNormal[2] = slot.c;
      director.spawn(name, triggerPoint, triggerNormal, 1);
    } else if (slot.kind === 3 || slot.kind === 4) {
      splashes.spawn(triggerPoint, slot.kind === 4 ? playerSplash : undefined);
    } else if (slot.kind === 5) {
      const name = emitterNames[slot.index];
      begunSlot = name === undefined ? -1 : begin(name);
    }
  };

  /** Reserves the projectile emitter at its exact point in the tick's effect order. */
  const queueBegin = (name: string) => {
    if (queue === undefined) return begin(name);
    begunSlot = -1;
    queue.push(5, emitterIndices.get(name) ?? -1, 0, 0, 0, 0, 0, 0);
    queue.drain();
    return begunSlot;
  };

  return {
    /** Binds the scene-owned queue before the first tick. */
    bind: (value: StartQueue) => {
      queue = value;
    },
    /** Starts a debris' own explosion at once (`explode` axis `(0, 0, 1)`). */
    explodeDebris: (name: string, position: Vec) => {
      queueExplosion(name, position, UP);
      queue?.drain();
    },
    queueBegin,
    queueExplosion,
    /** A bot's water splash (`createSplash`): the `PlayerSplash` datablock. */
    queuePlayerSplash: (position: Vec) => {
      queueSplash(position, true);
    },
    queueSplash,
    startTrigger
  };
};
