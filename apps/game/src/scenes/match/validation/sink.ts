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
import {
  Box3,
  type Material,
  type Mesh,
  type Object3D,
  Vector3
} from 'three/webgpu';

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
import {
  poseText,
  SINK_POSES,
  type SinkLayout,
  sinkLayout,
  type SinkLayoutInputs,
  SUNWARD_MIN_HEIGHT,
  type SunwardCaster
} from './poses.ts';
import { readSceneStats } from './scene-stats.ts';
import {
  darkestRatio,
  GUARD_SUN_ELEVATIONS_DEG,
  GUARD_SUN_TURNS_DEG,
  SHADOW_RATIO_MAX,
  shadowProbePoints,
  type TorquePoint
} from './shadow-probe.ts';
import { createSinkFx } from './sink-fx.ts';
import { stillDriverOf } from './still-sim.ts';

const log = createLogger().scope('sink');

/** The map whose emitter datablock a map without world emitters borrows for the sink's looping emitter. */
const EMITTER_DONOR_MAP = 'swamp';

/**
 * Frames the shadow guard draws after a view or scene change before it reads (T-467): enough for a temporal resolve's
 * history (TRAA, TAAU) to let go of the last image.
 */
const GUARD_HISTORY_FRAMES = 32;
/** Heights on the bot whose shadows bound the guard's window, metres above the feet (the bot is about 2 m tall). */
const FOOTPRINT_RISE = [0.6, 2.2] as const;
/** Half the guard window's width across the sun, metres. */
const FOOTPRINT_SIDE = 0.7;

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
 * The `sunward` pose's caster (T-450 fix wave): the static shapes the world draws (groups carrying their shape file in
 * `userData.shape`) that stand at least `SUNWARD_MIN_HEIGHT` tall within 100 m of the bot (world_1's rib bones and
 * skull), from their drawn bounds; of those, the one with the most others within 25 m (a ribcage before a lone bone),
 * the nearest to the bot on a tie, and its cluster's joint bounds: the beams then cross between several casters.
 * Undefined without one. Run once, after the world has drawn.
 */
const sunwardCasterOf = (
  scene: Object3D,
  bot: readonly [number, number, number]
): SunwardCaster | undefined => {
  const box = new Box3();
  const centre = new Vector3();
  const tall: {
    base: number;
    distance: number;
    name: string;
    top: number;
    x: number;
    y: number;
  }[] = [];

  scene.updateMatrixWorld(true);
  scene.traverse((node) => {
    if (typeof node.userData.shape !== 'string') return;
    box.setFromObject(node);
    if (box.isEmpty() || box.max.y - box.min.y < SUNWARD_MIN_HEIGHT) return;
    box.getCenter(centre);

    // Torque (x, y) is scene (x, -z).
    const distance = Math.hypot(centre.x - bot[0], -centre.z - bot[1]);

    if (distance <= 100) {
      tall.push({
        base: box.min.y,
        distance,
        name: node.name,
        top: box.max.y,
        x: centre.x,
        y: -centre.z
      });
    }
  });

  /** The tall shapes within 25 m of one (itself included). */
  const near = (one: (typeof tall)[number]) =>
    tall.filter((other) => Math.hypot(other.x - one.x, other.y - one.y) <= 25);
  let best: (typeof tall)[number] | undefined;

  for (const one of tall) {
    const count = near(one).length;
    const bestCount = best === undefined ? -1 : near(best).length;

    if (
      count > bestCount ||
      (count === bestCount && one.distance < (best?.distance ?? Infinity))
    ) {
      best = one;
    }
  }

  if (best === undefined) return undefined;

  const cluster = near(best);
  const base = Math.min(...cluster.map((one) => one.base));

  return {
    base,
    centre: [
      cluster.reduce((sum, one) => sum + one.x, 0) / cluster.length,
      cluster.reduce((sum, one) => sum + one.y, 0) / cluster.length
    ],
    height: Math.max(...cluster.map((one) => one.top)) - base,
    name: cluster.map((one) => one.name).join('+')
  };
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
      (effects as { advanceFrom: typeof frameAdvance }).advanceFrom = (
        clock,
        snapshot
      ) => {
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
  const layoutInputs: SinkLayoutInputs = {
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
    sunAzimuth: mapEnvironment.sun.azimuth,
    sunElevation: mapEnvironment.sun.elevation
  };
  const layout: SinkLayout = sinkLayout(layoutInputs);
  /**
   * The `sunward` pose once the world has drawn (T-450 fix wave): its caster search rays the drawn statics and terrain,
   * which are not in the scene yet when the layout is made; found on the first `setPose('sunward')`.
   */
  let sunward: SinkLayout | undefined;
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

    if (name === 'sunward') {
      sunward ??= sinkLayout({
        ...layoutInputs,
        ...(() => {
          const caster = sunwardCasterOf(world.scene, bot.curr.position);

          return caster === undefined ? {} : { sunwardCaster: caster };
        })()
      });
    }

    const text = (
      (name === 'sunward' ? sunward?.poses : layout.poses) as
        | Readonly<Record<string, string>>
        | undefined
    )?.[name];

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

  const probe = new Vector3();
  const probeWorld = new Vector3();
  const sunAt = new Vector3();
  const targetAt = new Vector3();
  /**
   * Whether the Modern lighting has settled (T-467): the ambient's static BVH built, its rebake scheduler idle with
   * nothing pending, the probe GI baked; true at once with no Modern ambient. The harness waits on the same condition
   * (`e2e/modern.ts` `LIGHTING_SETTLED`).
   */
  // spec: docs/specs/game/scenes/validation.md#the-harness
  const lightingSettled = () => {
    const ambient = (
      world.stack.pipeline.describe() as {
        ambient?: {
          bvh: unknown;
          probes: null | { ready: boolean };
          scheduler: { pending: number; state: string };
        };
      }
    ).ambient;

    if (ambient === undefined) return true;

    return (
      ambient.bvh !== 'building' &&
      ambient.scheduler.state === 'idle' &&
      ambient.scheduler.pending === 0 &&
      (ambient.probes === null || ambient.probes.ready)
    );
  };
  /** Draws frames until the lighting has settled (at most `limit` frames), then `after` more (a temporal history). */
  const settle = async (after: number, limit = 900) => {
    await nextFrames(2);
    for (let drawn = 0; drawn < limit && !lightingSettled(); drawn += 4) {
      await nextFrames(4);
    }
    await nextFrames(after);
  };
  /** Resolves after `count` animation frames (the engine draws one each). */
  const nextFrames = (count: number) =>
    new Promise<void>((resolve) => {
      let left = count;
      /** Counts one frame down. */
      const tick = () => {
        left -= 1;
        if (left <= 0) resolve();
        else requestAnimationFrame(tick);
      };

      requestAnimationFrame(tick);
    });
  /** A Torque point as pixel coordinates of a `width` x `height` read-back of the current camera, or null off screen. */
  const pixelOf = (point: TorquePoint, width: number, height: number) => {
    probe.set(point[0], point[2], -point[1]).project(world.camera);

    const u = (probe.x + 1) / 2;
    const v = (1 - probe.y) / 2;

    return probe.z > 1 || u < 0 || u > 1 || v < 0 || v > 1
      ? null
      : ([u * width, v * height] as const);
  };
  /** Rec. 709 luma of the 9 x 9 mean around pixel (x, y) of an RGBA frame. */
  const lumaAround = (
    pixels: Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number
  ) => {
    let sum = 0;

    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const px = Math.min(width - 1, Math.max(0, Math.round(x) + dx));
        const py = Math.min(height - 1, Math.max(0, Math.round(y) + dy));
        const at = (py * width + px) * 4;

        sum +=
          0.2126 * (pixels[at] ?? 0) +
          0.7152 * (pixels[at + 1] ?? 0) +
          0.0722 * (pixels[at + 2] ?? 0);
      }
    }

    return sum / 81;
  };
  /**
   * The sun-shadow guard (`shadow-probe.ts`, T-450 wave-B shadow fix): the ground in the bot's own shadow over the ground
   * beside it, from the current camera, read back without the HUD at the canvas size; passes at or under
   * `SHADOW_RATIO_MAX`. With `keepView` the camera stays at the check's view (the caller restores the pose).
   */
  // spec: docs/specs/game/scenes/validation.md#the-harness
  const shadowCheck = async (keepView = false, search = false) => {
    const drawn = world.stack.pipeline.describe() as {
      shadows?: { cascades?: number };
    };

    // No sun shadow is built at Shadow quality `classic`: nothing to judge.
    if ((drawn.shadows?.cascades ?? 0) <= 0) return null;

    // The sun at each of `GUARD_SUN_ELEVATIONS_DEG` for the frame (see `shadow-probe.ts`), put back afterwards.
    const levers = (
      globalThis as {
        botzin?: {
          levers?: {
            get: (path: string) => unknown;
            set: (path: string, value: unknown) => Promise<unknown>;
          };
        };
      }
    ).botzin?.levers;
    const offset = Number(levers?.get('sky.elevationOffset') ?? 0);
    const azimuthOffset = Number(levers?.get('sky.azimuthOffset') ?? 0);
    /** The sun's elevation now, degrees. */
    const sunElevation = () => {
      const toward = world.lighting.sun
        .getWorldPosition(sunAt)
        .sub(world.lighting.sun.target.getWorldPosition(targetAt));

      return (
        (Math.asin(toward.y / (Math.hypot(toward.x, toward.y, toward.z) || 1)) *
          180) /
        Math.PI
      );
    };
    const elevationNow = sunElevation();

    // The verdict is the mission's own sun (T-450 fix wave: the final validator ruled a minimum over nine suns lenient):
    // the lighting settled at the sun the map draws, then one reading. A sun at or under 5 degrees casts no short shadow
    // to judge: no verdict (null).
    await settle(GUARD_HISTORY_FRAMES);

    const missionReading = await measureShadow(keepView && !search);

    if (missionReading === null || !search) return missionReading;

    // `search` (a diagnostic, never the verdict): the same reading at each guard sun, to tell a placement that hides the
    // shadow at the mission's sun from a shadow that does not draw.
    const readings: { elevation: number; ratio: null | number; turn: number }[] =
      [];

    try {
      const mission = mapEnvironment.sun.elevation;

      for (const turn of GUARD_SUN_TURNS_DEG) {
        for (const elevation of GUARD_SUN_ELEVATIONS_DEG) {
          // The mission's elevation plus the offset, clamped to 90 (`sky-look.ts` `lightingOf`): an elevation past 90
          // (swamp's 170, a sun 10 degrees up behind the zenith) is reached from the other side instead, the azimuth
          // turned by 180 more and the raw elevation brought down to the guard's.
          const flip = mission > 90 ? 180 : 0;

          await levers?.set(
            'sky.azimuthOffset',
            ((azimuthOffset + turn + flip + 540) % 360) - 180
          );
          await levers?.set(
            'sky.elevationOffset',
            mission > 90
              ? Math.max(-120, elevation - mission)
              : offset + elevation - elevationNow
          );
          // T-467: the moved sun rebakes the static sun shadow, the sky ambient and the probes over many frames.
          await settle(GUARD_HISTORY_FRAMES);

          const reading = await measureShadow(false);

          readings.push({
            elevation,
            ratio:
              reading !== null && 'ratio' in reading
                ? reading.ratio
                : null,
            turn
          });
        }
      }
    } finally {
      await levers?.set('sky.elevationOffset', offset);
      await levers?.set('sky.azimuthOffset', azimuthOffset);
      await settle(GUARD_HISTORY_FRAMES);
    }

    return { ...missionReading, search: readings };
  };
  /** The guard's measure at the sun as it is now (see {@link shadowCheck}). */
  const measureShadow = async (keepView: boolean) => {
    // The light travels from its position toward its target (which follows the camera): the direction is the difference.
    const light = world.lighting.sun;
    const sun = light
      .getWorldPosition(sunAt)
      .sub(light.target.getWorldPosition(targetAt));
    const length = Math.hypot(sun.x, sun.y, sun.z) || 1;
    const toSun: TorquePoint = [
      sun.x / length,
      -sun.z / length,
      sun.y / length
    ];
    const feet: TorquePoint = [
      bot.curr.position[0],
      bot.curr.position[1],
      groundAt(bot.curr.position[0], bot.curr.position[1])
    ];
    const points = shadowProbePoints(feet, toSun, groundAt);

    if (points === undefined) return null;

    const { height, width } = context.renderer.domElement;
    // Its own view: above the shadow, off to its side across the sun's direction (the bot never stands between the
    // camera and its shadow), looking down at it, so no ridge or the bot hides the ground.
    const horizontal = Math.hypot(toSun[0], toSun[1]) || 1;
    const sideX = -toSun[1] / horizontal;
    const sideY = toSun[0] / horizontal;
    const middle: TorquePoint = [
      (points.shadowed[0] + points.lit[0]) / 2,
      (points.shadowed[1] + points.lit[1]) / 2,
      (points.shadowed[2] + points.lit[2]) / 2
    ];
    const refused = seam?.camera(
      poseText(
        [middle[0] - sideX * 7, middle[1] - sideY * 7, middle[2] + 9],
        middle
      )
    );

    if (typeof refused === 'string') return { pass: false, why: refused };

    // A temporal resolve (TRAA, TAAU) carries the last view in its history for a few dozen frames.
    await nextFrames(GUARD_HISTORY_FRAMES);
    world.camera.updateMatrixWorld();

    const shadowedAt = pixelOf(points.shadowed, width, height);
    const litAt = pixelOf(points.lit, width, height);

    if (shadowedAt === null || litAt === null) {
      setPose(pose);

      return { pass: false, points, why: 'a probe is off screen' };
    }

    await world.stack.readFrame(width, height, 0);

    const pixels = await world.stack.readFrame(width, height, 0);
    const shadowed = lumaAround(pixels, width, height, ...shadowedAt);
    const lit = lumaAround(pixels, width, height, ...litAt);
    // The same ground with the bots hidden: the ratio of the two is the bot's shadow alone, whatever the ground's own
    // albedo (two different patches of a textured terrain differ more than a faint shadow does). Hidden through their
    // materials: the match's driver sets the bot holders' own visibility every frame.
    const bots: Object3D[] = [];
    const botMaterials = new Map<Material, boolean>();

    world.scene.traverse((node) => {
      if (!('isSkinnedMesh' in node)) return;

      const mesh = node as unknown as Mesh;

      for (const material of Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material]) {
        if (!botMaterials.has(material))
          botMaterials.set(material, material.visible);
      }

      let top: Object3D = node;

      while (top.parent !== null && top.parent !== world.scene)
        top = top.parent;
      if (top.visible && !bots.includes(top)) bots.push(top);
    });
    for (const material of botMaterials.keys()) material.visible = false;
    await nextFrames(GUARD_HISTORY_FRAMES);
    await world.stack.readFrame(width, height, 0);

    const bare = await world.stack.readFrame(width, height, 0);

    for (const [material, visible] of botMaterials) material.visible = visible;
    await nextFrames(GUARD_HISTORY_FRAMES);

    const unshadowed = lumaAround(bare, width, height, ...shadowedAt);
    // The window: the ground where the live sun lays the bot's shadow (the shadows of its points 0.6 to 2.2 m up, 0.7 m
    // either side across the sun), off the bot's own pixels (a box 0.8 m around it, 2.3 m tall). T-450 fix wave: it was
    // any ground within 4 m of the feet, where the bot's contact darkening also read as a shadow.
    const drawnFeet = bots[0]?.getWorldPosition(probeWorld);
    const feetT: TorquePoint =
      drawnFeet === undefined
        ? feet
        : [drawnFeet.x, -drawnFeet.z, groundAt(drawnFeet.x, -drawnFeet.z)];
    /** The pixel box of a Torque box around the feet, from its eight corners. */
    const boxOf = (reach: number, top: number) => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;

      for (const dx of [-reach, reach]) {
        for (const dy of [-reach, reach]) {
          for (const dz of [0, top]) {
            const at = pixelOf(
              [feetT[0] + dx, feetT[1] + dy, feetT[2] + dz],
              width,
              height
            );

            if (at === null) continue;
            x0 = Math.min(x0, at[0]);
            y0 = Math.min(y0, at[1]);
            x1 = Math.max(x1, at[0]);
            y1 = Math.max(y1, at[1]);
          }
        }
      }

      return {
        x0: Math.floor(x0),
        x1: Math.ceil(x1),
        y0: Math.floor(y0),
        y1: Math.ceil(y1)
      };
    };
    /** The pixel box of the predicted shadow footprint on the ground (see the window above). */
    const footprintBox = () => {
      const horizontal = Math.hypot(toSun[0], toSun[1]) || 1;
      const away = [-toSun[0] / horizontal, -toSun[1] / horizontal] as const;
      const across = [-away[1], away[0]] as const;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;

      for (const rise of FOOTPRINT_RISE) {
        const reach = (rise * horizontal) / toSun[2];

        for (const side of [-FOOTPRINT_SIDE, FOOTPRINT_SIDE]) {
          const x = feetT[0] + away[0] * reach + across[0] * side;
          const y = feetT[1] + away[1] * reach + across[1] * side;
          const at = pixelOf([x, y, groundAt(x, y)], width, height);

          if (at === null) continue;
          x0 = Math.min(x0, at[0]);
          y0 = Math.min(y0, at[1]);
          x1 = Math.max(x1, at[0]);
          y1 = Math.max(y1, at[1]);
        }
      }

      return {
        x0: Math.floor(x0),
        x1: Math.ceil(x1),
        y0: Math.floor(y0),
        y1: Math.ceil(y1)
      };
    };
    const darkest = darkestRatio(
      pixels,
      bare,
      width,
      height,
      footprintBox(),
      boxOf(0.8, 2.3)
    );
    const ratio = darkest.ratio;
    // The ground's own facing to the sun at the predicted shadow (finite differences of the ground, Torque axes): at or
    // under 0.05 the ground there is in its own shade at this sun and no cast shadow can show (world_1's bot stands on
    // a slope turned from its 25 degree sun); reported with the verdict, which it does not change.
    const sx = points.shadowed[0];
    const sy = points.shadowed[1];
    const dzdx = (groundAt(sx + 0.5, sy) - groundAt(sx - 0.5, sy)) / 1;
    const dzdy = (groundAt(sx, sy + 0.5) - groundAt(sx, sy - 0.5)) / 1;
    const normalLength = Math.hypot(dzdx, dzdy, 1);
    const groundSunFacing =
      (-dzdx * toSun[0] - dzdy * toSun[1] + toSun[2]) / normalLength;

    // `keepView`: the harness takes the check's own frame first, then puts the pose back.
    if (!keepView) setPose(pose);

    return {
      darkestAt: darkest.at,
      groundSunFacing,
      lit,
      litAt,
      pass: ratio <= SHADOW_RATIO_MAX,
      pointRatio: unshadowed > 0 ? shadowed / unshadowed : 1,
      points,
      ratio,
      ratioMax: SHADOW_RATIO_MAX,
      shadowed,
      shadowedAt,
      sunElevationDeg: (Math.asin(toSun[2]) * 180) / Math.PI,
      unshadowed,
      ...(ratio > SHADOW_RATIO_MAX && groundSunFacing <= 0.05
        ? {
            why: `the ground at the bot's predicted shadow faces away from the sun (N.L ${groundSunFacing.toFixed(2)}): no cast shadow can show there at this sun`
          }
        : {})
    };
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
      /** The caster the `sunward` eye found (null before the pose is first set, or with none). */
      sunwardCaster: sunward?.sunwardCaster ?? null,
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
    /** The sun-shadow guard under the bot (`shadow-probe.ts`). */
    shadowCheck,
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
