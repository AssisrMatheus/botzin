// What the match decides to draw, and when (T-386, spec: docs/specs/game/engine/effects.md#kits-and-triggers): the trigger
// half of the effects. The kits in `render-kit/effects/` know how an effect looks and moves once started; this file reads the
// sim's snapshot and events on the tick they arrive and starts the effects, in the body's order, and wires the lightning, the
// footprints and the decals the match draws. Nothing here is a game rule (INV-STRUCTURE-005): it reads the snapshot's
// projectile poses and events and calls the kits. The stock `projectile.cc` / `explosion.cc` / `shapeBase.cc` reads are cited
// where each rule is used below.
import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';
import type { Object3D, PerspectiveCamera } from 'three/webgpu';

import {
  type loadMovieWasm,
  TRAIL,
  TRAIL_MODE
} from '@botzin/movie/movie-wasm';

import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type {
  Foot,
  FootprintShape
} from '../../render-kit/effects/footprints.ts';
import type { ParticleLayer } from '../../render-kit/effects/particle-layer.ts';
import type { createSplashes } from '../../render-kit/effects/splash.ts';
import type {
  WaterPlacement,
  WaterVolume
} from '../../render-kit/effects/water-volume.ts';
import type { LightningDesc } from '../../render-kit/world/map-environment.ts';
import type {
  Lightning,
  LightningBridge,
  ThunderCue
} from '../../renderer/lightning.ts';
import type { createExplosionDirector, Vector } from './explosion-director.ts';
import type { TerrainCast } from './sim/sim-loop.ts';
import type { SimSession } from './sim/sim-wasm.ts';

import {
  type BlowUp,
  blowUpExplosion,
  BOT_BLOW_UPS,
  ITEM_BLOW_UPS
} from '../../render-kit/effects/blow-up.ts';
import { createWaterVolume } from '../../render-kit/effects/water-volume.ts';
import {
  createLightning,
  RECORDS_PER_STRIKE,
  STOCK_LIGHTNING
} from '../../renderer/lightning.ts';
import { createFootstepTracker } from './audio/footsteps.ts';
import { blowUpPoint } from './blow-up-point.ts';
import { effectsParams } from './data/effects-params.ts';
import {
  impactBlock,
  namedBlock,
  WEAPON_PROJECTILES
} from './data/weapon-presentation.ts';
import { createTriggerQueue, type TriggerSlot } from './trigger-queue.ts';

/** The projectile model owned by the T-150 effects assembly. */
export const EFFECT_WEAPON = 'SingleCannon';

/** The simulation tick, in milliseconds. */
const TICK_MS = 32;

const ZERO: readonly [number, number, number] = [0, 0, 0];
const UP: readonly [number, number, number] = [0, 0, 1];

/** What the cannon triggers start effects through: the kit objects the effects file built from the match's data. */
export type CannonTriggerDeps = {
  readonly begin: (name: string) => number;
  readonly botExplosions?: Readonly<Record<string, BlowUp>>;
  readonly breakShape?: (url: string, at: Vector, yaw: number) => void;
  /** Records the previous client transform used to settle a debris piece. */
  readonly captureDebrisTick?: () => void;
  readonly director: ReturnType<typeof createExplosionDirector>;
  /** Starts the Modern explosion light of another weapon's impact (T-463, `explosion-flashes.ts`); none in Classic. */
  readonly flash?: (weapon: string, position: Vec3, explosion: string) => void;
  readonly layerList: readonly ParticleLayer[];
  readonly layerOf: (name: string) => ParticleLayer | undefined;
  /** Queues the projectile's explosion. */
  readonly queueExplosion?: (
    name: string,
    position: Vec3,
    normal: Vec3
  ) => void;
  /** Queues a water-crossing splash before emitting its trail. */
  readonly queueSplash?: (position: Vec3) => void;
  readonly splashes: ReturnType<typeof createSplashes>;
  readonly trail: ReturnType<MovieWasm['createTrail']>;
  readonly view: TriggerView;
  readonly water: WaterVolume;
};

/** What the trigger half publishes for the kit half to read: the followed bot's place, and whether any shot is in water. */
export type TriggerView = {
  /** Whether any projectile in flight is in water: the projectile light's colour (`hasWaterLight`). */
  anyInWater: boolean;
  /** Where the control object is, in Torque coordinates: the followed bot, or none. */
  control: undefined | Vec3;
};

/** One projectile in flight: the emitter slots it owns, whether it was in water and whether its trail has started. */
type Flight = {
  dryHandle: number;
  drySlot: number;
  dryWake: (() => void) | undefined;
  emitting: boolean;
  id: number;
  inWater: boolean;
  seen: boolean;
  splash: boolean;
  weapon: string;
  wetHandle: number;
  wetSlot: number;
  wetWake: (() => void) | undefined;
};

/** The movie module as the triggers use it (the trail block). */
type MovieWasm = Exclude<Awaited<ReturnType<typeof loadMovieWasm>>, Error>;

/**
 * The cannon's triggers: every simulation tick, the trail of each projectile in flight, the control object, the wind, and the
 * tick's explosions and blow-ups, each started once, on the tick it arrives.
 */
export const createCannonTriggers = ({
  begin,
  botExplosions = BOT_BLOW_UPS,
  breakShape,
  captureDebrisTick,
  director,
  flash,
  layerList,
  layerOf,
  queueExplosion,
  queueSplash,
  splashes,
  trail,
  view,
  water
}: CannonTriggerDeps) => {
  /** The projectiles the snapshots show: the emitter slots they own, whether they were in water and whether their trail has started. */
  const flying = new Map<number, Flight>();
  /** The states of `flying` in insertion order, walked by index each tick (no `Map` iterator). */
  const flyingList: Flight[] = [];

  const crossing: [number, number, number] = [0, 0, 0];

  /** The water or dry explosion of a projectile datablock at `position`. */
  const explode = (weapon: string, position: Vec3, normal: Vec3) => {
    const name = impactBlock(weapon, water.containsAt(position));
    if (name === '') return;
    flash?.(weapon, position, name);

    if (queueExplosion === undefined) {
      director.spawn(name, position as Vector, normal as Vector, 1);
    } else {
      queueExplosion(name, position, normal);
    }
  };

  /** The point a blow-up is drawn at (scratch: no per-event allocation). */
  const blowUpAt: [number, number, number] = [0, 0, 0];
  const BLOW_UP_NORMAL: Vector = [0, 0, 1];

  /**
   * The client's `ShapeBase::blowUp` (T-183, `blow-up.ts`): the explosion of a destroyed bot or item, at the entity's position
   * interpolated at this frame's alpha, the underwater datablock only when the point is in water and one exists. The axis
   * is `damageDir`, (0, 0, 1).
   */
  const blowUp = (
    snapshot: RenderSnapshot,
    entityId: number,
    position: Vec3,
    entry: BlowUp | undefined
  ) => {
    if (entry === undefined) {
      return;
    }

    blowUpPoint(snapshot, entityId, position, blowUpAt);
    if (entry.debrisUrl) {
      const bot = snapshot.entities.find((entity) => entity.id === entityId);
      breakShape?.(entry.debrisUrl, blowUpAt, bot?.curr.yaw ?? 0);
    }
    const name = blowUpExplosion(entry, water.containsAt(blowUpAt));
    if (queueExplosion === undefined) {
      director.spawn(name, blowUpAt, BLOW_UP_NORMAL, 1);
    } else {
      queueExplosion(name, blowUpAt, BLOW_UP_NORMAL);
    }
  };

  /**
   * `Projectile::emitParticles` of one tick's segment: the water tests decide what the segment emits, the segment goes into
   * the trail block and the Rust module emits (the velocity is the displacement over the tick, the axis the negated unit
   * velocity, `trail.rs`).
   */
  const emitTrail = (state: Flight, from: Vec3, to: Vec3) => {
    const fromWater = water.containsAt(from);
    const toWater = water.containsAt(to);

    if (!effectsParams.trail) {
      state.inWater = toWater;

      return;
    }

    let mode: number = TRAIL_MODE.none;

    if (!fromWater && !toWater) {
      mode = TRAIL_MODE.dry;
    } else if (fromWater && toWater) {
      mode = TRAIL_MODE.wet;
    } else if (water.surfaceCrossing(from, to, crossing)) {
      // Entering or leaving: a splash at the surface point, and each emitter takes its part of the segment.
      if (state.splash) {
        if (queueSplash === undefined) splashes.spawn(crossing);
        else queueSplash(crossing);
      }
      mode = fromWater ? TRAIL_MODE.leaving : TRAIL_MODE.entering;
    }

    if (mode !== TRAIL_MODE.none) {
      if (mode !== TRAIL_MODE.wet) state.dryWake?.();
      if (mode !== TRAIL_MODE.dry) state.wetWake?.();
    }
    const cells = trail.cells();

    cells[TRAIL.mode] = mode;
    cells[TRAIL.dryHandle] = state.dryHandle;
    cells[TRAIL.drySlot] = state.drySlot;
    cells[TRAIL.wetHandle] = state.wetHandle;
    cells[TRAIL.wetSlot] = state.wetSlot;
    cells[TRAIL.ms] = TICK_MS;
    // Literal indices: `from[axis] ?? 0` over a loop index is a tagged value that the lower tiers box (T-331).
    cells[TRAIL.from] = from[0];
    cells[TRAIL.from + 1] = from[1];
    cells[TRAIL.from + 2] = from[2];
    cells[TRAIL.to] = to[0];
    cells[TRAIL.to + 1] = to[1];
    cells[TRAIL.to + 2] = to[2];
    cells[TRAIL.crossing] = crossing[0];
    cells[TRAIL.crossing + 1] = crossing[1];
    cells[TRAIL.crossing + 2] = crossing[2];
    trail.emit();
    state.inWater = toWater;
  };

  // The wind last sent to the particle layers, and how many layers there were (NaN: nothing sent yet).
  const windSent: [number, number, number] = [Number.NaN, 0, 0];
  let windLayers = 0;

  /** The `defId` of the entity `id` in `entities`, or an empty string (a named lookup: no closure per event). */
  const defIdOf = (entities: RenderSnapshot['entities'], id: number) => {
    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (entity.id === id) {
        return entity.defId;
      }
    }

    return '';
  };

  /** One simulation tick: the trail of every projectile in flight, the control object, and the tick's explosions. */
  const onTick = (
    snapshot: RenderSnapshot,
    events: readonly {
      readonly event: RenderSnapshot['events'][number]['event'];
    }[]
  ) => {
    captureDebrisTick?.();
    // `ParticleEngine::windVelocity` is the sky's wind (`Sky::setWindVelocity`, `bin:0x60b090`), which is the direction
    // times the speed the server sent (`docs/research/play-gui.md`, "Wind source"); every particle accelerates along it
    // times its `windCoefficient` (`bin:0x5084ca`, `packages/movie/src/particles.rs` `set_wind`).
    const { windDirection, windSpeed } = snapshot.hud;
    const wx = windDirection[0] * windSpeed;
    const wy = windDirection[1] * windSpeed;
    const wz = windDirection[2] * windSpeed;

    // `wind` sets a value every later advance reads (`particles.rs` `set_wind`), so it is sent only when it changes or a
    // layer was added: a module call per layer per tick allocates its argument list (T-158).
    if (
      wx !== windSent[0] ||
      wy !== windSent[1] ||
      wz !== windSent[2] ||
      layerList.length !== windLayers
    ) {
      windSent[0] = wx;
      windSent[1] = wy;
      windSent[2] = wz;
      windLayers = layerList.length;
      for (
        let layerAt = 0, layerCount = layerList.length;
        layerAt < layerCount;
        layerAt += 1
      ) {
        const layer = layerList[layerAt];

        if (layer === undefined) {
          continue;
        }

        layer.rule.wind(wx, wy, wz);
      }
    }

    const { entities } = snapshot;

    view.control = undefined;
    for (
      let entityAt = 0, entityCount = entities.length;
      entityAt < entityCount;
      entityAt += 1
    ) {
      const entity = entities[entityAt];

      if (entity === undefined) {
        continue;
      }

      if (entity.id === snapshot.camera.follow) {
        view.control = entity.kind === 'bot' ? entity.curr.position : undefined;
        break;
      }
    }
    for (
      let knownAt = 0, knownCount = flyingList.length;
      knownAt < knownCount;
      knownAt += 1
    ) {
      const known = flyingList[knownAt];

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

      if (entity.kind !== 'projectile') {
        continue;
      }

      const block = namedBlock(WEAPON_PROJECTILES, entity.defId);
      if (block === undefined) continue;
      let state = flying.get(entity.id);

      if (state !== undefined && state.weapon !== entity.defId) {
        // The validation sink can change the held image while keeping its projectile entity id.
        flyingList.splice(flyingList.indexOf(state), 1);
        state = undefined;
      }
      if (state === undefined) {
        const dry = layerOf(block.dry);
        const wet = layerOf(block.wet);
        state = {
          dryHandle: dry?.rule.handle ?? 0,
          drySlot: block.dry ? begin(block.dry) : -1,
          dryWake: dry?.wake,
          emitting: false,
          id: entity.id,
          inWater: false,
          seen: true,
          splash: block.splash !== '',
          weapon: entity.defId,
          wetHandle: wet?.rule.handle ?? 0,
          wetSlot: block.wet ? begin(block.wet) : -1,
          wetWake: wet?.wake
        };
        flying.set(entity.id, state);
        flyingList.push(state);
      }
      state.seen = true;

      // The snapshot starts the first segment at shootFrom's actual launch point
      // (weapon.cs:143-155). A fragment can appear at rest there before its first step.
      if (!state.emitting) {
        const start = entity.prev.position;
        const end = entity.curr.position;
        if (start[0] === end[0] && start[1] === end[1] && start[2] === end[2]) {
          continue;
        }
        state.emitting = true;
        layerOf(block.dry)?.rule.emit(state.drySlot, start, UP, ZERO, 0);
        layerOf(block.wet)?.rule.emit(state.wetSlot, start, UP, ZERO, 0);
      }

      emitTrail(state, entity.prev.position, entity.curr.position);
    }

    view.anyInWater = false;

    let kept = 0;

    for (
      let stateAt = 0, stateCount = flyingList.length;
      stateAt < stateCount;
      stateAt += 1
    ) {
      const state = flyingList[stateAt];

      if (state === undefined) {
        continue;
      }

      if (state.seen) {
        view.anyInWater ||= state.inWater;
        flyingList[kept] = state;
        kept += 1;
      } else {
        flying.delete(state.id);
      }
    }
    flyingList.length = kept;

    for (
      let eventAt = 0, eventCount = events.length;
      eventAt < eventCount;
      eventAt += 1
    ) {
      const event = events[eventAt]?.event;

      if (event === undefined) {
        continue;
      }

      if (event.kind === 'explosion') {
        explode(event.weaponId, event.position, event.normal);
      } else if (event.kind === 'teleportEffect') {
        // TeleportEffectData's destruction in spawnTeleportEffect (fxdata.cs:2464-2487), at each supplied transform.
        if (queueExplosion === undefined)
          director.spawn(
            'RespawnTeleportExplosion',
            event.position as Vector,
            BLOW_UP_NORMAL,
            1
          );
        else
          queueExplosion(
            'RespawnTeleportExplosion',
            event.position,
            BLOW_UP_NORMAL
          );
      } else if (event.kind === 'destroyed') {
        blowUp(
          snapshot,
          event.botId,
          event.position,
          botExplosions[defIdOf(entities, event.botId)]
        );
      } else if (event.kind === 'boobyTrapExploded') {
        blowUp(snapshot, event.itemId, event.position, ITEM_BLOW_UPS.BoobyTrap);
      }
    }
  };

  /** Forgets every projectile in flight and the control object (a match restart). */
  const reset = () => {
    flying.clear();
    flyingList.length = 0;
    view.control = undefined;
  };

  return { onTick, reset };
};

/** `DefaultShape` (`script:base/server/player.cs:631-632`: `DecalData = LightMaleFootprint; decalOffset = 0.25`); every `BotNNShape` inherits it. */
const DEFAULT_SHAPE = {
  decal: 'LightMaleFootprint',
  offset: 0.25
} as const satisfies FootprintShape;

/** The two G2 shapes that override the decal (`script:base/server/player.cs:847-848`, `:862-863`; the offset is the same 0.25). */
export const SHAPE_FOOTPRINTS: Readonly<Record<string, FootprintShape>> = {
  BotG201Shape: { decal: 'FootPrint_g2_01', offset: 0.25 },
  BotG202Shape: { decal: 'FootPrint_g2_02', offset: 0.25 }
};

/**
 * The bots' footprint trigger (T-185, `player.cc:2062-2142`; the kit half is `render-kit/effects/footprints.ts`): one
 * simulation tick, the bots whose action thread passed a foot trigger leave a print at the pose they were drawn at when the
 * tick ran (`getRenderTransform()` in `processTick` is the last frame's, the state of the previous tick: `prev`, `HYPOTHESIS`;
 * a print is static once placed). The foot bookkeeping is `scenes/match/audio/footsteps.ts`.
 */
export const createFootprintSteps = ({
  footTriggers,
  print
}: {
  readonly footTriggers?: Parameters<typeof createFootstepTracker>[0];
  readonly print: (
    foot: Foot,
    shape: FootprintShape,
    position: Readonly<[number, number, number]>,
    yaw: number
  ) => void;
}) => {
  const tracker = createFootstepTracker(footTriggers);

  /** One simulation tick of the snapshot's bots. */
  const onTick = (snapshot: RenderSnapshot) => {
    const { entities } = snapshot;

    for (
      let botAt = 0, botCount = entities.length;
      botAt < botCount;
      botAt += 1
    ) {
      const bot = entities[botAt];

      if (bot === undefined) {
        continue;
      }

      if (bot.kind !== 'bot') {
        continue;
      }

      const foot = tracker.step(bot);

      if (foot !== undefined) {
        print(
          foot,
          Object.hasOwn(SHAPE_FOOTPRINTS, bot.defId)
            ? (SHAPE_FOOTPRINTS[bot.defId] ?? DEFAULT_SHAPE)
            : DEFAULT_SHAPE,
          bot.prev.position,
          bot.prev.yaw
        );
      }
    }

    tracker.endTick();
  };

  /** Forgets every bot's thread (a match restart). */
  const reset = () => {
    tracker.clear();
  };

  return { onTick, reset };
};

/** The ground under a strike and the bolt's wiring (T-203; the bolt itself is `renderer/lightning.ts`). */
export type MatchLightningDeps = {
  /** The module's lightning bridge of `capacity` records, or the error that made it fail (`sim.createLightningBridge`). */
  readonly createBridge: (capacity: number) =>
    | Error
    | (LightningBridge & {
        readonly ruleBuffer: NonNullable<LightningBridge['ruleBuffer']>;
      });
  /** The thunder through the match's audio, at the strike's place (`bin:0x502690`). */
  readonly onThunder: (cue: ThunderCue) => void;
  /** Called with the module's message when the bridge cannot be made; that strike pool is then not built. */
  readonly onUnavailable: (message: string) => void;
  /** The fraction of a segment at the first static or terrain it meets, `-1` for a miss (the session's ray). */
  readonly rayT: (from: Vec3Tuple, to: Vec3Tuple) => number;
  /** The `Lightning`s of the map's mission (swamp's and deadcolony's `Lightning(LightBoltz)`, none on world_1). */
  readonly rules: readonly LightningDesc[];
  readonly scene: { readonly add: (object: Object3D) => unknown };
  readonly seed: readonly [number, number];
  /** The session a strike asks for its bot target (the local one, or the rollback one). */
  readonly session: () => Pick<SimSession, 'lightningTarget'> | undefined;
  /** The simulation's terrain-only ray. */
  readonly terrainCast: Pick<TerrainCast, 't'>;
  /** The match loader for the frames of a visible reviewed strike. */
  readonly textures?: WorldTextures;
  /** The map's water placements, for a bolt that ends on the surface. */
  readonly waters: readonly WaterPlacement[];
};

type Vec3Tuple = [number, number, number];

/**
 * The map's lightning (T-203): swamp's and deadcolony's `Lightning(LightBoltz)`, none on world_1. The strikes are presentation
 * driven by the match seed and the sim tick (`packages/sim/src/lightning.rs`); the ray that ends a bolt is `processEvent`'s over
 * the session's terrain and statics, and the map's water. A map without a `Lightning` builds none.
 */
export const createMatchLightning = ({
  createBridge,
  onThunder,
  onUnavailable,
  rayT,
  rules,
  scene,
  seed,
  session,
  terrainCast,
  textures,
  waters
}: MatchLightningDeps) => {
  const lightnings: Lightning[] = [];
  const water = waters.length === 0 ? undefined : createWaterVolume(waters);
  const from: Vec3Tuple = [0, 0, 0];
  const to: Vec3Tuple = [0, 0, 0];
  const crossing: Vec3Tuple = [0, 0, 0];

  /** `z` where a vertical segment first meets a static, the terrain or water, else the terrain's height, else 0. */
  const groundAt = (x: number, y: number, top: number, bottom: number) => {
    from[0] = x;
    from[1] = y;
    from[2] = top;
    to[0] = x;
    to[1] = y;
    to[2] = bottom;
    const fraction = rayT(from, to);
    let ground = fraction >= 0 ? top + (bottom - top) * fraction : Number.NaN;

    if (
      water?.surfaceCrossing(from, to, crossing) === true &&
      (Number.isNaN(ground) || crossing[2] > ground)
    ) {
      ground = crossing[2];
    }
    if (!Number.isNaN(ground)) {
      return ground;
    }
    // `findHeight`: the terrain below the box, 0 outside it.
    to[2] = -10_000;
    const below = terrainCast.t(from, to);

    return below >= 0 ? top + (-10_000 - top) * below : 0;
  };

  /** Builds one `Lightning` over `rule` and adds it to the scene; `undefined` when the module cannot make its buffers. */
  const make = (rule: LightningDesc) => {
    const bridge = createBridge(RECORDS_PER_STRIKE);

    if (bridge instanceof Error) {
      onUnavailable(bridge.message);

      return undefined;
    }
    const strikes = createLightning({
      bridge,
      groundAt,
      onThunder,
      onUnavailable,
      rule,
      seed,
      /** The bot the strike ends on, read from the session's state on the tick that fires it (T-235). */
      target: (index, out) =>
        session()?.lightningTarget(bridge.ruleBuffer, seed, index, out) ??
        false,
      textures
    });

    scene.add(strikes.mesh);
    lightnings.push(strikes);

    return strikes;
  };

  for (const rule of rules) {
    make(rule);
  }

  /** The clock {@link update} hands to {@link updateFrom}: one object, rewritten per call. */
  const pace = { seconds: 0 };
  /** Draws every strike at `clock.seconds` (T-203, T-400). */
  const updateFrom = (
    clock: { readonly seconds: number },
    tick: number,
    camera: PerspectiveCamera
  ) => {
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < lightnings.length; index += 1) {
      lightnings[index]?.update(clock.seconds, tick, camera);
    }
  };

  return {
    /** The strikes' states, for the debug seam. */
    describe: () => lightnings.map((strikes) => strikes.describe()),
    /** Frees every strike pool. */
    dispose: () => {
      for (const strikes of lightnings) strikes.dispose();
    },
    /** One simulation tick: the strike clocks reach `tick`. */
    onTick: (tick: number) => {
      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
      for (let index = 0; index < lightnings.length; index += 1) {
        lightnings[index]?.onTick(tick);
      }
    },
    /**
     * The dev path (T-203): starts a strike now at the Torque point `(x, y)`. A map without a `Lightning` gets one over the
     * stock constructor's values (`STOCK_LIGHTNING`) with `fields` laid on top (a mission's own values, for a look check on a
     * map that has none); it keeps no schedule of its own (`strikesPerMinute` 0).
     */
    strikeAt: (
      x: number,
      y: number,
      seconds: number,
      fields?: Partial<LightningDesc>
    ) => {
      const strikes =
        lightnings[0] ??
        make({ ...STOCK_LIGHTNING, strikesPerMinute: 0, ...fields });

      strikes?.strikeAt(x, y, seconds);
    },
    /** The strikes the sim tick has reached, drawn at their age (T-203). */
    update: (seconds: number, tick: number, camera: PerspectiveCamera) => {
      pace.seconds = seconds;
      updateFrom(pace, tick, camera);
    },
    /**
     * {@link update} with the animation clock read from `clock.seconds` instead of an argument: a double read from a field
     * and passed to a call that is not inlined is a new heap number every frame (T-400). The same draws.
     */
    updateFrom
  };
};

/** The scene-owned trigger queue handed to the cannon after it loads. */
export type EffectTriggerQueue = ReturnType<typeof createTriggerQueue>;

/** What the match's effects call on each of its parts (structural: the parts are built where their inputs are). */
type Part = { readonly dispose: () => void; readonly reset: () => void };

/**
 * The match's effects as the body drives them: one tick, one frame's time, a restart and the end. The order of each call is
 * the body's: a tick runs the lightning, the cannon's effects, then the footprints; time advances the cannon's effects, the
 * world's emitters, then the decals; a restart resets the cannon's effects, the emitters, the decals, then the footprints; the
 * end frees the lightning, the cannon's effects, the emitters, then the decals.
 */
export const createMatchEffects = ({
  cannon,
  decals,
  footprints,
  lightning
}: {
  readonly cannon:
    | (Part & {
        readonly advanceFrom: (
          clock: { readonly deltaMs: number },
          snapshot?: RenderSnapshot
        ) => void;
        readonly bindTriggerQueue?: (queue: EffectTriggerQueue) => void;
        readonly onTick: (snapshot: RenderSnapshot, events: TickEvents) => void;
        readonly startTrigger?: (slot: TriggerSlot) => void;
      })
    | undefined;
  readonly decals: Part & {
    readonly advanceFrom: (clock: { readonly deltaMs: number }) => void;
  };
  readonly footprints: Parameters<typeof createFootprintSteps>[0];
  readonly lightning: Pick<
    ReturnType<typeof createMatchLightning>,
    'dispose' | 'onTick'
  >;
}) => {
  const footprintShapes = [
    DEFAULT_SHAPE,
    SHAPE_FOOTPRINTS.BotG201Shape,
    SHAPE_FOOTPRINTS.BotG202Shape
  ];
  const shapeIndices = new Map(
    footprintShapes.map((shape, index) => [shape, index])
  );
  const footprintPosition: [number, number, number] = [0, 0, 0];
  const effectQueue = createTriggerQueue(
    4096,
    () => {
      if (import.meta.env.DEV) console.warn('effect trigger queue full');
    },
    (slot) => {
      if (slot.kind >= 2) {
        cannon?.startTrigger?.(slot);
        return;
      }
      const shape = footprintShapes[slot.index];
      if (shape === undefined) return;
      footprintPosition[0] = slot.x;
      footprintPosition[1] = slot.y;
      footprintPosition[2] = slot.z;
      footprints.print(
        slot.kind === 0 ? 'left' : 'right',
        shape,
        footprintPosition,
        slot.a
      );
    }
  );
  cannon?.bindTriggerQueue?.(effectQueue);
  const steps = createFootprintSteps({
    footTriggers: footprints.footTriggers,
    /** Queues the footprint's pose while the snapshot still belongs to this tick. */
    print: (foot, shape, position, yaw) => {
      const slot = effectQueue.reserve();
      if (slot === undefined) return;
      slot.kind = foot === 'left' ? 0 : 1;
      slot.index = shapeIndices.get(shape) ?? 0;
      slot.x = position[0];
      slot.y = position[1];
      slot.z = position[2];
      slot.a = yaw;
      slot.b = 0;
      slot.c = 0;
    }
  });
  let worldEmitters:
    (Part & { readonly advance: (deltaMs: number) => void }) | undefined;
  /** The clock {@link advance} hands to {@link advanceFrom}: one object, rewritten per call. */
  const pace = { deltaMs: 0 };
  /** Frame time: the cannon's effects (with the latest snapshot), the world's emitters, the decals (T-400). */
  const advanceFrom = (
    clock: { readonly deltaMs: number },
    snapshot?: RenderSnapshot
  ) => {
    effectQueue.drain();
    cannon?.advanceFrom(clock, snapshot);
    worldEmitters?.advance(clock.deltaMs);
    decals.advanceFrom(clock);
  };

  return {
    /** Frame time: the cannon's effects (with the latest snapshot), the world's emitters, the decals. */
    advance: (deltaMs: number, snapshot?: RenderSnapshot) => {
      pace.deltaMs = deltaMs;
      advanceFrom(pace, snapshot);
    },
    /**
     * {@link advance} with the frame time read from `clock.deltaMs` instead of an argument: a double read from a field and
     * passed to a call that is not inlined is a new heap number every frame (T-400). The same writes.
     */
    advanceFrom,
    /** Binds combat effects that arrived after the first playable frame. */
    attachCannon: (loaded: NonNullable<typeof cannon>) => {
      cannon = loaded;
      cannon.bindTriggerQueue?.(effectQueue);
    },
    /** Hands over the world's emitters once they are loaded (they load after the cannon's effects). */
    attachWorldEmitters: (set: typeof worldEmitters) => {
      worldEmitters = set;
    },
    /** Frees every part. */
    dispose: () => {
      effectQueue.dispose();
      lightning.dispose();
      cannon?.dispose();
      worldEmitters?.dispose();
      decals.dispose();
    },
    /** One simulation tick of the match. */
    onTick: (report: {
      readonly events: TickEvents;
      readonly snapshot: RenderSnapshot;
    }) => {
      // A later tick may emit particles before this frame's advance. Start the previous tick's effects first.
      effectQueue.drain();
      lightning.onTick(report.snapshot.tick);
      cannon?.onTick(report.snapshot, report.events);
      // The snapshot's pooled positions can be overwritten by the next tick; start its effects while they are current.
      effectQueue.drain();
      steps.onTick(report.snapshot);
    },
    /** A match restart: every pool back to its baseline. */
    reset: () => {
      effectQueue.clear();
      cannon?.reset();
      worldEmitters?.reset();
      decals.reset();
      steps.reset();
    },
    /** Advances the stage's effects only: the queue and the cannon's kits, not the world's emitters or the decals. */
    stageAdvance: (deltaMs: number) => {
      pace.deltaMs = deltaMs;
      effectQueue.drain();
      cannon?.advanceFrom(pace);
    },
    /** Ends the stage: the queue forgets what is left and the cannon's pools return to their baseline. */
    stageEnd: () => {
      effectQueue.clear();
      cannon?.reset();
    },
    /**
     * Starts the effects of a synthetic tick, as the warm-up stage does (T-503): the cannon's triggers over the stage's
     * snapshot and events, with the queue drained around them. No lightning, no footprints, no sim.
     */
    stageStart: (report: {
      readonly events: TickEvents;
      readonly snapshot: RenderSnapshot;
    }) => {
      effectQueue.drain();
      cannon?.onTick(report.snapshot, report.events);
      effectQueue.drain();
    }
  };
};

/** The events of one tick, as the effects read them. */
type TickEvents = readonly {
  readonly event: RenderSnapshot['events'][number]['event'];
}[];
