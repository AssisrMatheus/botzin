// What a bot does in water (T-184): the stock `Player` client rules that make the splash, the foam, the droplets and the
// bubbles, with the values of the bot's datablock. Stock Torque `vendor/tge14/$HWNDPARENT/engine/game/player.cc`:
// `Player::advanceTime` (`:1195`) runs, once per frame, `updateSplash` (`:4082`), `updateFroth(dt)` (`:4115`) and then keeps
// `mLastPos = getPosition()`. The binary's `updateSplash` is `bin:0x4b0970` and equals stock (speed from the vtable's
// `getVelocity` (`+0xe8`) against `splashVelocity` (`PlayerData+0xbf4`) and `isMounted` (`+0x1b4`); `pointInWater` of the
// position and of `mLastPos` (`bin:0x4afa60`); the dot with (0, 0, -1) against `splashAngle / 360` (`PlayerData+0xbf8`,
// `_DAT_00727960`); a water ray from `mLastPos` to the position; `createSplash` (`bin:0x4a8730`); `mBubbleEmitterTime`
// (`+0x1d8`) set to 0). The field table that registers `splash`, `splashVelocity`, `splashAngle`, `splashFreqMod`,
// `splashVelEpsilon`, `bubbleEmitTime` and `splashEmitter[3]` is at `bin:0x49f2a0..` (`PlayerData` offsets `0xbec`, `0xbf4`,
// `0xbf8`, `0xbfc`, `0xc00`, `0xc04`, `0xc18`); the constructor defaults are `bin:0x4a8ad0` (stock `player.cc:218`).
// `updateFroth` (bin:0x4ac3b0) and `collidingWithWater` (bin:0x4a8620) use the stock rates and contact segment.
//
// Presentation only (INV-STRUCTURE-005). The server side does nothing of this: the bot's position and velocity come from
// the snapshot. Motion follows INV-PLATFORM-007: the splash decision uses the tick's position and velocity (the original's
// `getPosition()` and `getVelocity()` change once per tick), and every emission is made at the position interpolated at the
// frame's alpha, for the frame's milliseconds (`getRenderPosition()`, `dt`).
import type { EntityView } from '@botzin/snapshot/types';

import type { Vector } from '../../render-kit/effects/effect-blocks.ts';
import type { WaterVolume } from '../../render-kit/effects/water-volume.ts';

import { hypot3 } from '../../render-kit/effects/hypot.ts';
import { createFootstepTracker, type Foot } from './audio/footsteps.ts';

/**
 * `PlayerData` of `DefaultShape` (`script:base/server/player.cs:581`; every `BotNNShape` inherits it): the water fields.
 * `footstepSplashHeight` (`:660`) is the foot sound's height (`player.cc:4012`), not an emitter's; T-185 owns it.
 */
export const PLAYER_WATER = {
  /** `mBubbleEmitterTime` runs this long after a splash (`bubbleEmitTime`, `script:base/server/player.cs:644`). */
  bubbleEmitTime: 0.4,
  cite: 'script:base/server/player.cs:637-648 (`DefaultShape`)',
  /** The constructor's start of `mBubbleEmitterTime` (`player.cc:804`): no bubbles until the first splash. */
  initialBubbleTime: 10,
  /** `Splash = PlayerSplash` (`:637`). */
  splash: 'PlayerSplash',
  /** `splashAngle = 67` (`:639`): the dot with straight down must reach `splashAngle / 360`. */
  splashAngle: 67,
  /** `splashEmitter[0..2]` (`:643-645`): droplets and foam while the bot cuts the surface, bubbles after a splash. */
  splashEmitters: [
    'PlayerFoamDropletsEmitter',
    'PlayerFoamEmitter',
    'PlayerBubbleEmitter'
  ],
  /** `splashFreqMod = 300` (`:640`): milliseconds of foam emission per metre per second per second of frame time. */
  splashFreqMod: 300,
  /** `splashVelEpsilon = 0.6` (`:641`): below this speed the foam emits nothing. */
  splashVelEpsilon: 0.6,
  /** `splashVelocity = 4` (`:638`): the least speed that makes a splash. */
  splashVelocity: 4
} as const;

/** `BUBBLE_EMITTER`: the index of the bubble emitter in `splashEmitters` (`player.h`, `NUM_SPLASH_EMITTERS` 3). */
const BUBBLE = 2;

/** A tick, in seconds (`TickMs`). */
export const TICK_SECONDS = 0.032;

/**
 * `updateSplash`'s test (`player.cc:4082`, `bin:0x4b0970`): whether a bot that moved from `last` to `current` at
 * `velocity` (length `speed`) splashes into the water, and where (the surface point, written into `crossing`). The
 * bot's water sounds (T-187, `scenes/match/audio/water-sounds.ts`) take `createSplash`'s sound from the same decision.
 */
export const splashesInto = (
  water: WaterVolume,
  last: Readonly<Vector>,
  current: Readonly<Vector>,
  velocity: Readonly<Vector>,
  speed: number,
  crossing: Vector
) => {
  if (
    speed < PLAYER_WATER.splashVelocity ||
    (current[0] === last[0] && current[1] === last[1] && current[2] === last[2])
  ) {
    return false;
  }

  if (!water.containsAt(current) || water.containsAt(last)) {
    return false;
  }

  // `mDot(norm, (0, 0, -1)) < splashAngle / 360` returns: the bot must be moving down at a good pace.
  if (-velocity[2] / speed < PLAYER_WATER.splashAngle / 360) {
    return false;
  }

  return water.surfaceCrossing(last, current, crossing);
};

/** What the water rules ask of the effects. */
export type PlayerWaterHooks = {
  /** A fresh emitter of the datablock `name`: its slot, or -1. */
  readonly begin: (name: string) => number;
  /** `emitParticles(point, axis (0, 0, 1), velocity, ms)` of a slot (it keeps its own last point). */
  readonly emit: (
    name: string,
    slot: number,
    point: Vector,
    velocity: Vector,
    ms: number
  ) => void;
  /** `createSplash`: a `PlayerSplash` at the surface point. */
  readonly splash: (point: Vector) => void;
};

/** What the rules keep of one bot: `Player::mLastPos`, `mBubbleEmitterTime`, `mSplashEmitter[]`, `mLastWaterPos`. */
type BotWater = {
  bubbleTime: number;
  readonly id: number;
  lastPosition: Vector;
  /** Start of the next Classic wake segment after the bot loses surface contact. */
  readonly lastWaterPosition: Vector;
  seeded: boolean;
  seen: boolean;
  slots: [number, number, number];
};

// spec: docs/specs/game/engine/effects.md#kits-and-triggers
/** The rules for every bot. */
export const createPlayerWater = ({
  footTriggers,
  heights,
  hooks,
  steppedSpray,
  water
}: {
  readonly footTriggers?: Parameters<typeof createFootstepTracker>[0];
  readonly heights: Readonly<Record<string, number>>;
  readonly hooks: PlayerWaterHooks;
  readonly steppedSpray?: () => boolean;
  readonly water: WaterVolume;
}) => {
  const steps = createFootstepTracker(footTriggers);
  let fractionalMs = 0;
  const bots = new Map<number, BotWater>();
  /** The same states in insertion order (the order a `Map` walks), so a frame walks them by index, no iterator. */
  const botList: BotWater[] = [];
  const velocity: Vector = [0, 0, 0];
  const render: Vector = [0, 0, 0];
  const top: Vector = [0, 0, 0];
  const point: Vector = [0, 0, 0];
  const crossing: Vector = [0, 0, 0];
  const here: Vector = [0, 0, 0];
  const names = PLAYER_WATER.splashEmitters;

  /** The emitter slot of `index`, made when first needed. */
  const slotOf = (state: BotWater, index: number) => {
    let slot = state.slots[index] ?? -1;

    if (slot < 0) {
      slot = hooks.begin(names[index] ?? '');
      state.slots[index] = slot;
    }

    return slot;
  };

  /** `updateSplash`. */
  const updateSplash = (state: BotWater, current: Vector, speed: number) => {
    if (
      splashesInto(
        water,
        state.lastPosition,
        current,
        velocity,
        speed,
        crossing
      )
    ) {
      hooks.splash(crossing);
      state.bubbleTime = 0;
    }
  };

  /** `updateFroth`. */
  const updateFroth = (
    state: BotWater,
    current: Vector,
    height: number,
    speed: number,
    dt: number,
    ms: number,
    stepped: boolean,
    foot: Foot | undefined,
    yaw: number
  ) => {
    state.bubbleTime += dt;

    // Bubbles follow the bot for `bubbleEmitTime` after a splash: `emitParticles(mLastPos, renderPosition, ...)`.
    if (state.bubbleTime < PLAYER_WATER.bubbleEmitTime) {
      const slot = slotOf(state, BUBBLE);
      const name = names[BUBBLE];

      hooks.emit(name, slot, state.lastPosition, velocity, 0);
      hooks.emit(name, slot, render, velocity, ms);
    }

    // `collidingWithWater`: the ray from the head to the feet meets the surface (`player.cc:4219`).
    top[0] = current[0];
    top[1] = current[1];
    top[2] = current[2] + height;

    if (!water.surfaceCrossing(top, current, point)) {
      state.lastWaterPosition[0] = state.lastPosition[0];
      state.lastWaterPosition[1] = state.lastPosition[1];
      state.lastWaterPosition[2] = state.lastPosition[2];
      state.seeded = false;

      return;
    }

    if (stepped) {
      // A switch back to Classic resumes at the surface contact before any lateral foot offset.
      state.lastWaterPosition[0] = point[0];
      state.lastWaterPosition[1] = point[1];
      state.lastWaterPosition[2] = point[2];
      // A surface-straddling footfall plants a small kick at its decal offset (DefaultShape, player.cs:632).
      // Seed the slot at the new foot before emitting so it never connects two steps across the stride.
      if (
        foot !== undefined &&
        speed >= PLAYER_WATER.splashVelEpsilon &&
        state.bubbleTime >= PLAYER_WATER.bubbleEmitTime
      ) {
        const side = foot === 'left' ? -0.25 : 0.25;
        point[0] += Math.cos(yaw) * side;
        point[1] += Math.sin(yaw) * side;
        for (let index = 0; index < BUBBLE; index += 1) {
          const name = names[index] ?? '';
          const slot = slotOf(state, index);
          hooks.emit(name, slot, point, velocity, 0);
          hooks.emit(name, slot, point, velocity, 35);
        }
      }
      state.seeded = false;
      return;
    }
    const rate = Math.trunc(
      (speed < PLAYER_WATER.splashVelEpsilon ? 0 : speed) *
        PLAYER_WATER.splashFreqMod *
        dt
    );

    for (let index = 0; index < BUBBLE; index += 1) {
      const slot = slotOf(state, index);
      const name = names[index] ?? '';

      // `mLastWaterPos = mLastPos` while out of the water: the emitter's stream starts where the bot was.
      if (!state.seeded) {
        hooks.emit(name, slot, state.lastWaterPosition, velocity, 0);
      }
      hooks.emit(name, slot, point, velocity, rate);
    }
    state.seeded = true;
  };

  /**
   * One frame: `Player::advanceTime` of every bot in `entities`, at `frame.alpha` between its last two ticks, for `ms` whole
   * milliseconds (`(U32)(dt * 1000)`).
   */
  const update = (
    entities: readonly EntityView[],
    frame: { readonly alpha: number },
    deltaMs: number
  ) => {
    // WHY: `alpha` is read here from the snapshot, not passed as a number: a double passed to a call that is not inlined is boxed (T-328).
    const { alpha } = frame;
    if (deltaMs <= 0) {
      return;
    }

    const stepped = steppedSpray?.() === true;
    // Torque advances its client objects by integer SimTime (gameProcess.cc:193). Recover elapsed whole
    // milliseconds across Classic frames so a fractional refresh period never slows the wake or bubble clock.
    const elapsed = stepped ? deltaMs : fractionalMs + deltaMs;
    const ms = Math.trunc(elapsed);
    fractionalMs = stepped ? 0 : elapsed - ms;
    if (ms === 0) return;

    for (
      let knownAt = 0, knownCount = botList.length;
      knownAt < knownCount;
      knownAt += 1
    ) {
      const known = botList[knownAt];

      if (known === undefined) {
        continue;
      }

      known.seen = false;
    }

    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (
        entity.kind !== 'bot' ||
        (entity.life !== 'alive' && entity.life !== 'dead')
      ) {
        continue;
      }

      const current = entity.curr.position;
      const before = entity.prev.position;
      let state = bots.get(entity.id);

      if (state === undefined) {
        state = {
          bubbleTime: PLAYER_WATER.initialBubbleTime,
          id: entity.id,
          lastPosition: [current[0], current[1], current[2]],
          lastWaterPosition: [current[0], current[1], current[2]],
          seeded: false,
          seen: true,
          slots: [-1, -1, -1]
        };
        bots.set(entity.id, state);
        botList.push(state);
      }
      state.seen = true;

      // `getVelocity()`: the client's velocity is the tick's displacement over the tick (`HYPOTHESIS`: the snapshot has no
      // velocity field; the server velocity the client reads is the same motion).
      for (let axis = 0; axis < 3; axis += 1) {
        velocity[axis] =
          ((current[axis] ?? 0) - (before[axis] ?? 0)) / TICK_SECONDS;
        render[axis] =
          (before[axis] ?? 0) +
          ((current[axis] ?? 0) - (before[axis] ?? 0)) * alpha;
      }
      const speed = hypot3(velocity[0], velocity[1], velocity[2]);
      const height = heights[entity.defId] ?? 0;
      here[0] = current[0];
      here[1] = current[1];
      here[2] = current[2];

      updateSplash(state, here, speed);
      updateFroth(
        state,
        here,
        height,
        speed,
        ms / 1000,
        ms,
        stepped,
        stepped ? steps.step(entity) : undefined,
        entity.curr.yaw
      );
      state.lastPosition[0] = here[0];
      state.lastPosition[1] = here[1];
      state.lastPosition[2] = here[2];
    }

    let kept = 0;

    for (
      let stateAt = 0, stateCount = botList.length;
      stateAt < stateCount;
      stateAt += 1
    ) {
      const state = botList[stateAt];

      if (state === undefined) {
        continue;
      }

      if (state.seen) {
        botList[kept] = state;
        kept += 1;
      } else {
        bots.delete(state.id);
      }
    }
    botList.length = kept;
    steps.endTick();
  };

  return {
    /** Forgets every bot (a match restart). */
    clear: () => {
      fractionalMs = 0;
      steps.clear();
      bots.clear();
      botList.length = 0;
    },
    update
  };
};
