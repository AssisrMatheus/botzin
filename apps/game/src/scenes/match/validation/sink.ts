// The kitchen-sink scene (T-452): one map's whole world as the match builds it (terrain, interiors, shapes, liquids, sky,
// fog, the map's world emitters and lightning), the bots of the simulation's tick-0 state with their animation running,
// one more looping particle emitter beside the first bot, an explosion and a lightning strike on demand, and named
// camera poses, with no match simulation: the match's own composition (`composeMatch`) runs over a still driver
// (`still-sim.ts`), so no tick ever runs. The render-side `sky`, `fog` and `weather` levers and the `sink` group (pose,
// strike, explode) are bound while it is active. Debug builds behind `?debug` only: the match's definition imports this
// module dynamically behind the build gate (`scenes/match/scene.ts`) and hands it the match's composition, so a production build holds none of it.
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { createLogger } from '@botzin/log/logger';

import type { EngineContext } from '../../../engine/engine.ts';
import type { SceneContext } from '../../../engine/scenes/scene-definition.ts';
import type { MatchData } from '../resolve.ts';
import type {
  CreateMatchBody,
  MatchComposition,
  MatchModules
} from '../scene.ts';
import type { SimFiles } from '../sim/sim-files.ts';
import type { MatchWorld } from '../world.ts';

import { WEAPONS_WITH_PROJECTILES } from '../../../render-kit/stack/features/emissive/emissive-decisions.ts';
import {
  bindSkyLookLevers,
  weatherLookParams,
  windInto
} from '../../../render-kit/stack/sky-look.ts';
import { fluidRegion } from '../../../render-kit/world/water-depth.ts';
import { EFFECT_WEAPON } from '../effect-triggers.ts';
import { createTickDriver } from '../sim/tick-driver.ts';
import { bindSinkLevers } from './levers.ts';
import { SINK_POSES, type SinkLayout, sinkLayout } from './poses.ts';
import { readSceneStats } from './scene-stats.ts';
import { createSinkFx } from './sink-fx.ts';
import { stillDriverOf } from './still-sim.ts';

const log = createLogger().scope('sink');

/** The map whose emitter datablock a map without world emitters borrows for the sink's looping emitter. */
const EMITTER_DONOR_MAP = 'swamp';

/** What the sink reads of the match's debug seam (`scenes/match/debug-seam.ts`). */
type MatchSeam = {
  readonly camera: (value: null | string) => null | string;
  readonly strike: (x: number, y: number) => unknown;
};

/** The ground under `(x, y)`: the highest terrain or static hit of a vertical ray, or a liquid surface above it. */
const groundOf =
  (
    rayT: (
      from: [number, number, number],
      to: [number, number, number]
    ) => number,
    waters: SimFiles['mapEnvironment']['waters']
  ) =>
  (x: number, y: number) => {
    const top = 4000;
    const fraction = rayT([x, y, top], [x, y, -top]);
    let ground = fraction >= 0 ? top - 2 * top * fraction : Number.NaN;

    for (const { position, scale } of waters) {
      if (
        x >= position[0] &&
        x <= position[0] + scale[0] &&
        y >= position[1] &&
        y <= position[1] + scale[1]
      ) {
        const { surfaceZ } = fluidRegion(position, scale);

        if (Number.isNaN(ground) || surfaceZ > ground) ground = surfaceZ;
      }
    }

    return ground;
  };

/**
 * Composes the sink over the match's modules: the match's world, effects and debug seam, the still driver instead of a
 * stepping one, then the sink's own parts once the tick-0 snapshot exists (the layout, the looping emitter, the levers).
 */
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
export const composeSink = async (
  context: SceneContext<EngineContext>,
  data: MatchData,
  { composeMatch, matchModules }: MatchComposition
): ReturnType<CreateMatchBody> => {
  const still = stillDriverOf(createTickDriver);
  /** Whether the static effects hold the effects' frame clock (`sink-fx.ts`). */
  let fxHeld = false;
  const captured: {
    effects?: ReturnType<MatchModules['createMatchEffects']>;
    emitterPoint?: readonly [number, number, number];
    files?: SimFiles;
    loop?: ReturnType<MatchModules['createSimLoop']>;
    rayT?: (
      from: [number, number, number],
      to: [number, number, number]
    ) => number;
    world?: MatchWorld;
  } = {};
  const modules: MatchModules = {
    ...matchModules,
    /** The match's effects, kept so the sink can hand them an explosion. */
    createMatchEffects: (deps) => {
      const effects = matchModules.createMatchEffects(deps);
      const frameAdvance = effects.advanceFrom;

      captured.effects = effects;
      /** The static effects' hold (T-463, `sink-fx.ts`): the frame clock stops reaching the effects while a phase is held. */
      (effects as { advanceFrom: typeof frameAdvance }).advanceFrom = (clock, snapshot) => {
        if (!fxHeld) frameAdvance(clock, snapshot);
      };

      return effects;
    },
    /** The match's world, kept for the layout, the fog and the lighting. */
    createMatchWorld: async (inputs) => {
      const world = await matchModules.createMatchWorld(inputs);

      if (!(world instanceof Error)) captured.world = world;

      return world;
    },
    /** The match's sim loop over the still driver: the session exists, no tick runs. */
    createSimLoop: (options) => {
      const loop = matchModules.createSimLoop({
        ...options,
        createDriver: still.create
      });

      captured.loop = loop;
      captured.rayT = loop.rayT;

      return loop;
    },
    /** The boot files, kept for the content and the map's environment. */
    loadSimFiles: async (map, sim) => {
      const files = await matchModules.loadSimFiles(map, sim);

      if (!(files instanceof Error)) captured.files = files;

      return files;
    },
    /** The map's world emitters, with the sink's looping emitter as one more node (drawn by the match's own path). */
    readWorldEmitters: (content, map) => {
      const own = matchModules.readWorldEmitters(content, map);
      const added = withSinkEmitter(
        matchModules.readWorldEmitters,
        own,
        content,
        map
      );

      if (added === undefined) return own;
      captured.emitterPoint = added.point;

      return added.data;
    }
  };
  const body = await composeMatch(context, data, modules);

  if (body instanceof Error) return body;

  const { files, rayT, world } = captured;
  const snapshot = still.snapshot.base();
  const bot =
    snapshot === undefined || snapshot instanceof Error
      ? undefined
      : snapshot.entities.find((entity) => entity.kind === 'bot');

  if (
    files === undefined ||
    rayT === undefined ||
    world === undefined ||
    bot === undefined
  ) {
    body.scene.dispose();

    return new Error(
      `the sink could not lay out ${data.params.map}: ${snapshot instanceof Error ? snapshot.message : 'no world, ray or bot at tick 0'}`
    );
  }

  const { mapEnvironment } = files;
  const firstWater = mapEnvironment.waters[0];
  const groundAt = groundOf(rayT, mapEnvironment.waters);
  const layout: SinkLayout = sinkLayout({
    bot: { position: bot.curr.position, yaw: bot.curr.yaw },
    emitter: captured.emitterPoint ?? bot.curr.position,
    groundAt,
    ...(firstWater === undefined
      ? {}
      : {
          liquid: {
            max: [
              firstWater.position[0] + firstWater.scale[0],
              firstWater.position[1] + firstWater.scale[1]
            ],
            min: [firstWater.position[0], firstWater.position[1]],
            surfaceZ: fluidRegion(firstWater.position, firstWater.scale)
              .surfaceZ
          }
        }),
    sunAzimuth: mapEnvironment.sun.azimuth
  });
  const seam = body.match as MatchSeam | undefined;
  // The static projectile and explosion (T-463, owner 2026-11-20), through the match's own paths.
  const effects = captured.effects;
  const mounted = bot.mountedWeapon;
  const fx = createSinkFx(
    layout.fx,
    {
      /** Steps the effects past the hold. */
      advanceEffects: (ms) => {
        effects?.advance(ms);
      },
      /** The still snapshot. */
      base: () => {
        const base = still.snapshot.base();

        return base instanceof Error ? undefined : base;
      },
      /** One tick of the effects. */
      onTick: (tickSnapshot, events) => {
        effects?.onTick({ events, snapshot: tickSnapshot });
      },
      setExtraEntities: still.snapshot.setExtraEntities,
      /** Holds the effects' frame clock. */
      setHeld: (next) => {
        fxHeld = next;
      }
    },
    {
      explosion: true,
      explosionPeriod: 3,
      explosionPhase: -1,
      projectile: true,
      weapon:
        mounted !== null && WEAPONS_WITH_PROJECTILES.includes(mounted)
          ? mounted
          : EFFECT_WEAPON
    }
  );
  let pose: string = SINK_POSES[0];
  let strikes = 0;
  let explosions = 0;

  /** Points the camera at a named pose (or `match`: the match's own camera); returns why it was refused, or null. */
  const setPose = (name: string) => {
    if (seam === undefined) return 'no debug seam';
    if (name === 'match') {
      pose = name;

      return seam.camera(null);
    }

    const text = (layout.poses as Readonly<Record<string, string>>)[name];

    if (text === undefined)
      return `no pose ${name}; poses: ${SINK_POSES.join(', ')}, match`;

    pose = name;

    return seam.camera(text);
  };

  /** One explosion of the cannon's projectile datablock at the layout's point, handed to the effects as a tick's event. */
  const explode = () => {
    const base = still.snapshot.base();

    if (
      captured.effects === undefined ||
      base === undefined ||
      base instanceof Error
    ) {
      return 'the effects are not loaded';
    }

    explosions += 1;
    captured.effects.onTick({
      events: [
        {
          event: {
            kind: 'explosion',
            normal: [0, 0, 1],
            position: layout.explosion,
            weaponId: EFFECT_WEAPON
          }
        }
      ] as unknown as RenderSnapshot['events'],
      snapshot: base
    });

    return null;
  };

  /** One lightning strike at the layout's point (the map's own `Lightning`, or the stock one on a map without). */
  const strike = () => {
    if (seam === undefined) return 'no debug seam';
    strikes += 1;
    seam.strike(layout.strike[0], layout.strike[1]);

    return null;
  };

  const sinkSeam = {
    /** The sink's state: the map, the active pose, the layout and the counts of triggered effects. */
    describe: () => ({
      bot: { position: bot.curr.position, yaw: bot.curr.yaw },
      emitter: captured.emitterPoint ?? null,
      explosions,
      fx: fx.describe(),
      layout,
      map: data.params.map,
      pose,
      strikes,
      wind: weatherLookParams
    }),
    explode,
    fx,
    /** The named poses as dev-camera text (a Classic match opened with `?camera=<text>` draws from the same eye). */
    poses: () => ({ ...layout.poses }),
    /** The scene's frame numbers without the canvas HUD (`scene-stats.ts`), for the harness's drawn check. */
    sceneStats: () => readSceneStats(world.stack, context.renderer.domElement),
    /** Points the camera at a named pose, or `match` for the match's own camera; returns why it was refused, or null. */
    setPose,
    strike
  };

  setPose(pose);

  /** The overridden wind's direction (scratch) and the override's last values. */
  const windDirection: [number, number, number] = [0, 0, 0];
  let windKey = '';

  return {
    ...body,
    scene: {
      ...body.scene,
      /** Binds the sink's lever groups, then activates the match's composition. */
      activate: () => {
        const binder = context.debug?.levers;

        if (binder !== undefined) {
          context.disposer.add(
            bindSkyLookLevers(binder, {
              fog: world.stack.fog,
              lighting: world.lighting,
              missionFog: {
                color: mapEnvironment.sky.fogColor,
                distance:
                  world.switches.devFogStart ?? mapEnvironment.sky.fogDistance,
                visibleDistance: mapEnvironment.sky.visibleDistance
              },
              missionSun: mapEnvironment.sun
            })
          );
          context.disposer.add(bindSinkLevers(binder, sinkSeam));
        }

        body.scene.activate();
      },
      /** The wind override, then the match's frame (which renders). */
      frame: (info) => {
        const overridden = weatherLookParams.windOverride;
        const key = overridden
          ? `${String(weatherLookParams.windAzimuth)}:${String(weatherLookParams.windSpeed)}`
          : '';

        if (key !== windKey) {
          windKey = key;
          const speed = windInto(weatherLookParams, windDirection);

          still.snapshot.setWind(
            overridden ? windDirection : undefined,
            speed ?? 0
          );
        }

        fx.frame(info.deltaS);
        body.scene.frame(info);
      }
    },
    seams: { ...body.seams, sink: sinkSeam }
  };
};

/**
 * The map's world emitters with one more `ParticleEmitterNode`, the sink's looping emitter: the map's first world-emitter
 * datablock (on a map without one, the donor map's), 3 m east of the map's first spawn point (`content.maps.<map>.spawns`).
 * `undefined` (logged) when there is no datablock or spawn point: the sink draws the map's own emitters alone.
 */
const withSinkEmitter = (
  read: MatchModules['readWorldEmitters'],
  own: ReturnType<MatchModules['readWorldEmitters']>,
  content: unknown,
  map: string
) => {
  const source =
    own instanceof Error || own.blocks.length === 0
      ? read(content, EMITTER_DONOR_MAP)
      : own;
  const block = source instanceof Error ? undefined : source.blocks[0];
  const spawn = (
    content as {
      readonly maps?: Readonly<
        Record<
          string,
          {
            readonly spawns?: readonly {
              readonly position?: readonly number[];
            }[];
          }
        >
      >;
    }
  ).maps?.[map]?.spawns?.[0]?.position;
  const [x, y, z] = spawn ?? [];

  if (
    block === undefined ||
    x === undefined ||
    y === undefined ||
    z === undefined
  ) {
    log.warn('sink emitter unavailable', {
      map,
      message:
        source instanceof Error
          ? source.message
          : 'no emitter datablock or spawn point'
    });

    return undefined;
  }

  const point: readonly [number, number, number] = [x + 3, y, z];
  const base = own instanceof Error ? { blocks: [], nodes: [] } : own;

  return {
    data: {
      blocks: base.blocks.some((known) => known.name === block.name)
        ? base.blocks
        : [...base.blocks, block],
      nodes: [
        ...base.nodes,
        {
          axis: [0, 0, 1] as const,
          degrees: 0,
          emitter: block.name,
          name: 'SinkEmitter',
          point,
          speed: 1,
          timeMultiple: 1
        }
      ]
    },
    point
  };
};
