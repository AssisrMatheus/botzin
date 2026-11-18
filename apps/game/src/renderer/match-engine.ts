// The match side of the shell (T-059): boots three.js on WebGPU, runs the simulation on the fixed tick, and each
// frame draws the latest snapshot interpolated between its last two ticks. It decides no rule: positions, phases
// and health come out of the WebAssembly simulation, and reach the HUD only through the bus (INV-STRUCTURE-005,
// INV-DATA-001). Dev only: it loads the original terrain and the converted bot from `work/` (INV-ORIGINALS-002).
import type { ContentKeys } from '@botzin/snapshot/snapshot';
import type {
  EntityView,
  GameEvent,
  RenderSnapshot
} from '@botzin/snapshot/types';

import { resolve } from '@botzin/graphics-presets/preset';
import { createLogger } from '@botzin/log/logger';
import { contentKeys } from '@botzin/snapshot/snapshot';
import { materialColor } from 'three/tsl';
import {
  type AnimationMixer,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  TextureLoader,
  Vector2,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { EngineContext } from '../engine/engine.ts';
import type { FrameInfo } from '../engine/loop.ts';
import type { ClipSampler } from '../render-kit/animation/clip-sampler.ts';
import type { createToneGrade } from '../render-kit/stack/features/tone-grade.ts';
import type { MatchData } from '../scenes/match/resolve.ts';
import type {
  InputSource,
  TickReport
} from '../scenes/match/sim/tick-driver.ts';

import { createMatchAudio } from '../audio/match-audio.ts';
import { readMissionSounds } from '../audio/mission-audio.ts';
import { DEBUG_BUILD } from '../debug/debug-build.ts';
import { changedPixels } from '../debug/frame-diff.ts';
import {
  renderObjectCounts,
  trackUniformGroups
} from '../debug/uniform-groups.ts';
import {
  createFootprints,
  type DECAL_BLOCKS,
  DECAL_TEXTURES
} from '../effects/footprints.ts';
import {
  EFFECT_WEAPON,
  loadSingleCannonEffects,
  type SingleCannonEffects
} from '../effects/singlecannon-effects.ts';
import { createWaterVolume } from '../effects/water-volume.ts';
import { readWorldEmitters } from '../effects/world-emitter-data.ts';
import { createDisposer, type Disposer } from '../engine/disposer.ts';
import {
  loadPackTexture,
  loadTextureSelections,
  selectedTexture
} from '../engine/ktx-textures.ts';
import { FRAME_DELTA_S, FRAME_ELAPSED_S } from '../engine/loop.ts';
import {
  clearActiveMatch,
  writeActiveMatch
} from '../engine/versions/active-match.ts';
import { BUILD_RELEASE } from '../engine/versions/build-versions.ts';
import { DEV } from '../engine/versions/compatibility.ts';
import {
  blendPose,
  blendPoseInto,
  createPoseScratch,
  toScene
} from '../match/interpolation.ts';
import { SHAPE_FACTS } from '../render-kit/shapes/shape-detail.ts';
import {
  loadBotModel,
  loadItemModel,
  loadWeaponModel
} from '../render-kit/shapes/shape-template.ts';
import {
  createShapeView,
  type ShapeView,
  TRANSFORM_STRIDE,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_YAW,
  TRANSFORM_Z
} from '../render-kit/shapes/shape-view.ts';
import { DETAIL_VIEWPORT_WIDTH } from '../render-kit/shapes/static-detail.ts';
import { ADDITIVE_LAYER } from '../render-kit/stack/features/additive-pass.ts';
import { createRenderStack } from '../render-kit/stack/render-stack.ts';
import { markFogOrigin } from '../render-kit/stack/world-fog-shapes.ts';
import {
  type LightningDesc,
  readMapEnvironment,
  terrainRoute
} from '../render-kit/world/map-environment.ts';
import {
  loadMapWorld,
  WORLD_CANVAS_HEIGHT,
  WORLD_DETAIL_HEIGHT,
  WORLD_VIEW_CELLS
} from '../render-kit/world/map-world.ts';
import { readMissionWall } from '../render-kit/world/mission-area-wall.ts';
import {
  type CameraMode,
  type CameraPose,
  createCameraDirector,
  createCameraRig,
  createModeReadout,
  orbitPose,
  type RayCast,
  SAMPLE_EYE_ELEVATION,
  SAMPLE_HEAD_YAW,
  SAMPLE_ORBIT_ELEVATION,
  SAMPLE_ORBIT_YAW,
  SAMPLE_POS,
  thirdPersonPose,
  type Vec3
} from '../scenes/match/camera-rig.ts';
import { createControls } from '../scenes/match/controls.ts';
import { createHudWiring } from '../scenes/match/hud-wiring.ts';
import { createMatchHudFeed } from '../scenes/match/match-hud-feed.ts';
import { createNetDriver } from '../scenes/match/net/net-driver.ts';
import { createNetLink } from '../scenes/match/net/net-link.ts';
import { gateIoOf } from '../scenes/match/net/select-transport.ts';
import { createTimeBlock } from '../scenes/match/sim/fixed-loop.ts';
import { createInputSource } from '../scenes/match/sim/input-source.ts';
import { clientIdsOf } from '../scenes/match/sim/match-setup.ts';
import { createFireScript } from '../scenes/match/sim/scripted-inputs.ts';
import {
  loadSimWasm,
  type NetSession,
  type SimSession
} from '../scenes/match/sim/sim-wasm.ts';
import { createMatchDriver } from '../scenes/match/sim/tick-driver.ts';
import { chat } from '../shell/hud/chat-store.ts';
import { createBotAnimator, SYNC_ALPHA, SYNC_PITCH } from './bot-animator.ts';
import { lookCameraAt } from './camera-look.ts';
import { cameraParams } from './camera-params.ts';
import { createDecals } from './decals.ts';
import {
  devManifest,
  fetchDevBytes,
  fetchDevText,
  loadTerrainData
} from './dev-assets.ts';
import {
  applyDevCamera,
  applyMatchFarPlane,
  applyMatchFov,
  DEV_CAMERA_MARKER,
  type DevCamera,
  MATCH_HORIZONTAL_FOV,
  parseDevCamera,
  sceneToTorque,
  verticalFov
} from './dev-camera.ts';
import {
  DEV_POSE_MARKER,
  type DevPose,
  parseDevPose,
  torqueMatrix
} from './dev-pose.ts';
import { createFoliage } from './foliage.ts';
import { type GuiFont, loadGuiFont } from './gui-font.ts';
import { weaponImageOf } from './image-animation.ts';
import {
  createLightning,
  type Lightning,
  RECORDS_PER_STRIKE,
  STOCK_LIGHTNING
} from './lightning.ts';
import { sceneryOf } from './map-scenery.ts';
import { loadMatchReplicas } from './match-replicas.ts';
import { loadMatchSceneObjects } from './match-scene-objects.ts';
import {
  plateFields,
  plateFieldsInto,
  terrainBlocks
} from './nameplate-rules.ts';
import { createNameplates, type PlateInput } from './nameplate.ts';
import { createPrecipitation, type Precipitation } from './precipitation.ts';
import {
  createProjectedShadows,
  type ProjectedShadows
} from './projected-shadow-view.ts';
import { shapeBoundsOf } from './projected-shadow.ts';
import { createRadar, type Radar } from './radar.ts';
import { bindRenderer } from './renderer-binding.ts';
import { trajectoryAidParams } from './trajectory-aid-params.ts';
import {
  END_FLOATS as AID_END_FLOATS,
  MAX_SAMPLES as AID_MAX_SAMPLES,
  SAMPLE_FLOATS as AID_SAMPLE_FLOATS,
  aidVisible,
  createTrajectoryAid,
  effectiveCeiling
} from './trajectory-aid.ts';
import { createUnderwaterSync } from './underwater-filter.ts';
import { animationSeconds } from './water-clock.ts';
import { fluidRegion } from './water-depth.ts';
import { createWindArrow, type WindArrow } from './wind-arrow.ts';
import { loadWorldEmitters, type WorldEmitterSet } from './world-emitters.ts';
import { createWorldLabels } from './world-labels.ts';

const log = createLogger().scope('match');

/** `T` with its fields writable: a per-entity scratch record the frame refills in place. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const PROJECTILE_COLOUR = 0xff7a00;

/** The converted `Bot01Shape` the match loads. */
const BOT_SHAPE_URL = '/__dev/bot01.ktx2.glb';
/**
 * The fixed offset of the debug `focus` view, in scene units: behind (+Z), above, and the point it looks at. The match
 * camera is the original's chase and orbit camera (`frameCamera`, T-151).
 */
const CAMERA_OFFSET = new Vector3(0, 5, 14);
const LOOK_HEIGHT = 1;
/** Half the size, in device pixels, of the window around a bot where the with/without comparison counts. */
const INSPECT_HALF = 70;
/** How many recent frame alphas the debug seam keeps. */
const ALPHA_TRAIL = 64;
/** Resolves when the GPU has finished the work submitted so far (no-op where the backend has no WebGPU queue). */
const gpuIdle = async (renderer: WebGPURenderer) => {
  const device = (
    renderer.backend as {
      device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
    }
  ).device;

  await device?.queue?.onSubmittedWorkDone?.();
};
/**
 * The match's field-item limit: `fieldItems.maxItems` of the loaded content (`$Game::MaxItems`, `script:base/server/game.cs:6`),
 * or `null` when the content has none.
 */
const fieldItemLimit = (content: unknown) => {
  const items: unknown =
    typeof content === 'object' && content !== null
      ? Reflect.get(content, 'fieldItems')
      : undefined;
  const limit: unknown =
    typeof items === 'object' && items !== null
      ? Reflect.get(items, 'maxItems')
      : undefined;

  return typeof limit === 'number' ? limit : null;
};

/** The most wall-clock time one frame feeds the loop, in milliseconds; a longer gap is a stall, not play time. */
const MAX_FRAME_MS = 250;
/**
 * How often a rollback match runs its loop and moves its messages, in milliseconds. The loop is not tied to the draw
 * rate: a slow frame must not delay inputs the other peer is waiting for (ADR 0006).
 */
const PUMP_MS = 8;
/** How often the network panel is refreshed from the module's counters. */
const NET_HUD_MS = 250;
/** How many events the test seam keeps. */
const EVENT_TRAIL = 500;

/**
 * What the match's body takes from the engine: the page's bus and canvas, the one renderer and KTX2 loader (the body
 * neither creates nor disposes them) and the page's capabilities (a host shares its room through them). Every debug
 * switch is a param in the match's data: the body reads no URL.
 */
// spec: docs/specs/game/engine/engine-and-scene.md#the-split
export type MatchContext = Pick<
  EngineContext,
  'bus' | 'canvas' | 'ktx' | 'page' | 'renderer'
>;

/** Indicates that the match could not start: missing dev assets, a refused setup or a bad model. */
export class MatchStartError extends Error {
  readonly code = 'match-start' as const;
  readonly name = 'MatchStartError';
}

/**
 * Creates the match's body from the data its `resolve` returned: everything the match draws, simulates and plays,
 * built on the engine's renderer. Resolves to the failure when anything it needs is missing. It draws nothing by
 * itself: the returned `scene` is driven by the engine's loop (`frame`), attaches its input and bus bindings on
 * `activate`, and releases everything it created on `dispose`.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createMatchEngine = async (
  { bus, canvas, ktx, page, renderer }: MatchContext,
  data: MatchData
) => {
  const preset = resolve({ base: 'classic' }, {});
  if (preset instanceof Error) return preset;
  if (DEBUG_BUILD) {
    const requested = data.params.debug.preset;
    if (requested !== null && requested !== 'classic' && requested !== 'modern')
      console.warn('preset parameter ignored', { requested });
  }

  const { room, setup, transport: transportPlan } = data;
  const { map } = data.params;
  const { seed } = data.params.setup;
  const { aim, idle, lagMs, script, shots } = data.params.debug;
  const debugParams = data.params.debug;
  const manualClock = data.params.debug.clock === 'manual';

  const debugPerformance = import.meta.env.DEV && debugParams.performance;
  // The three.js Inspector, dev only (T-095): `?debug&inspector`. The import sits behind `import.meta.env.DEV`, so a
  // production build never contains the module or the addon.
  const inspector =
    debugPerformance && debugParams.inspector
      ? (await import('../debug/dev-inspector.ts')).attachInspector(renderer)
      : undefined;

  // The restart check names the group of every uniform buffer (T-220); debug and dev only.
  const uniformTracker = DEBUG_BUILD
    ? trackUniformGroups(renderer.info)
    : undefined;

  // The GUI font (T-115) is owned here: freed by `fail` on a failed boot and by `dispose` at teardown.
  const owned: {
    font?: GuiFont;
    projectedShadows?: ProjectedShadows;
    radar?: Radar;
    /** The render stack's teardowns: the pipeline, the fog node and the lighting, last created first. */
    stack?: Disposer;
    windArrow?: WindArrow;
    /** The map world's teardowns (`loadMapWorld`). */
    world?: Disposer;
  } = {};
  // What a failed boot must release besides `owned`: the renderer and its device are the engine's and outlive a match
  // that failed to start, so nothing is freed by disposing them any more. Each resource adds its release when it is
  // built; `fail` runs them last built first. A match that starts releases through `dispose` instead.
  const built: (() => void)[] = [];

  /** Releases what the boot created so far and returns the failure that stopped it; the renderer is the engine's. */
  const fail = (error: Error) => {
    for (let index = built.length - 1; index >= 0; index -= 1) {
      built[index]?.();
    }

    built.length = 0;
    uniformTracker?.dispose();
    owned.font?.dispose();
    owned.windArrow?.dispose();
    owned.radar?.dispose();
    owned.stack?.dispose();
    owned.world?.dispose();
    owned.projectedShadows?.dispose();
    inspector?.dispose();

    return error;
  };

  const manifest = await devManifest();

  if (!manifest.match || !manifest.environment) {
    return fail(
      new MatchStartError(
        'the dev server has no match assets (work/assets, work/converted incl. the sky and water textures, packages/sim/dist); run pnpm --filter @botzin/asset-pack and pnpm --filter @botzin/sim build'
      )
    );
  }

  // spec: docs/specs/game/shell.md#simulation-loop
  const simRoute = `/sim/dev/${encodeURIComponent(map)}`;
  const [contentText, simBytes] = await Promise.all([
    fetchDevText(`${simRoute}/content.json`),
    fetchDevBytes('/sim.wasm')
  ]);

  if (contentText instanceof Error) return fail(contentText);
  if (typeof contentText !== 'string')
    return fail(new MatchStartError('a dev asset had an unexpected type'));

  const content: unknown = JSON.parse(contentText);
  // The map's environment and terrain placement from the content (T-193): `environments.<map>` and `maps.<map>`.
  const mapEnvironment = readMapEnvironment(content, map);

  if (mapEnvironment instanceof Error) {
    return fail(new MatchStartError(mapEnvironment.message));
  }

  const [terrainFile, shapeBlob, terrainShape, terrainMaterials] =
    await Promise.all([
      fetchDevBytes(`${simRoute}/terrain.ter`),
      fetchDevBytes(`${simRoute}/shapes.blob`),
      loadTerrainData(`${simRoute}/terrain.ter`),
      loadTerrainData(terrainRoute(mapEnvironment))
    ]);

  for (const part of [
    terrainFile,
    shapeBlob,
    simBytes,
    terrainShape,
    terrainMaterials
  ]) {
    if (part instanceof Error) {
      return fail(part);
    }
  }

  if (
    !(terrainFile instanceof Uint8Array) ||
    !(simBytes instanceof Uint8Array) ||
    !(shapeBlob instanceof Uint8Array) ||
    terrainShape instanceof Error ||
    terrainMaterials instanceof Error
  ) {
    return fail(new MatchStartError('a dev asset had an unexpected type'));
  }

  // spec: docs/specs/game/shell.md#simulation-loop
  const terrainData = {
    ...terrainShape,
    alphaMaps: terrainMaterials.alphaMaps,
    materials: terrainMaterials.materials
  };

  const keys: ContentKeys = contentKeys(
    content as {
      bots: object;
      fieldItems: { defs: object };
      weapons: object;
    }
  );
  const placement = {
    position: mapEnvironment.terrain.position,
    squareSize: mapEnvironment.terrain.squareSize
  };

  const sim = await loadSimWasm(simBytes);

  if (sim instanceof Error) {
    return fail(sim);
  }

  const selections = await loadTextureSelections().catch((error: unknown) =>
    error instanceof Error ? error : new MatchStartError(String(error))
  );
  if (selections instanceof Error) return fail(selections);
  /** Loads a selected texture through the engine's shared loader. */
  const loadTexture = (url: string) => loadPackTexture(ktx, url);
  // The scene holds the sky, the light, the terrain and one holder per entity; the projected shadows draw from it (T-216).
  const scene = new Scene();
  const camera = new PerspectiveCamera(55, 16 / 9, 0.1, 6000);

  // The original's 90 degrees horizontal at every aspect (T-131, ADR 0018 Decision 7 d).
  applyMatchFov(camera);
  // The original's far plane is the sky's visible distance: `GameProcessCameraQuery` `bin:0x4840e0` stores [sky+0xe44]
  // as farPlane at `0x484162`, 1000 without a sky (T-279).
  applyMatchFarPlane(camera, mapEnvironment.sky.visibleDistance);
  // Dev only (T-089): `?debug&fogstart=<d>` starts the haze at `d`; the page read it, the match and the kit read no URL.
  const devFogStart =
    debugPerformance && debugParams.fogStart !== null
      ? debugParams.fogStart
      : undefined;
  // The lighting, the fog model and the pipeline from the Classic preset (render-kit.md, T-368).
  const stackDisposer = createDisposer();
  owned.stack = stackDisposer;
  const stack = createRenderStack(
    { camera, disposer: stackDisposer, renderer, scene },
    preset,
    {
      ...(devFogStart === undefined ? {} : { fogStart: devFogStart }),
      sky: mapEnvironment.sky,
      sun: mapEnvironment.sun
    }
  );
  if (stack instanceof Error) return fail(stack);
  const { lighting, pipeline } = stack;
  // The overlay layers the output stage composites, bottom first: the nameplates, the wind arrow, the radar (T-374).
  const [plateLayer, windLayer, radarLayer] = pipeline.overlays.layers;
  /** The capture's layers: only the nameplates, as the read-back always held (bit 0, `plateLayer`). */
  const CAPTURE_LAYERS = 0b001;
  /** The canvas's drawing size, refilled each frame for the nameplates' target. */
  const overlaySize = new Vector2();
  const fogModel = stack.fog;
  // The original's projected shadows (T-216): the stock `Shadow` class, drawn over the terrain by the lightmap material.
  const projectedShadows = createProjectedShadows({
    haze: fogModel.hazeInto,
    /** The sun's travel direction in Torque axes: the stock shadow light. */
    lightDirection: () => lighting.sunDirection,
    renderer,
    scene
  });
  owned.projectedShadows = projectedShadows;
  // The terrain, the sky and the water, the statics and the interiors, built by the kit (render-kit.md, T-368).
  const worldDisposer = createDisposer();
  owned.world = worldDisposer;
  const worldInputs = {
    content,
    environment: mapEnvironment,
    fullTerrain: debugPerformance && debugParams.fullTerrain,
    interiorHazeOnly: DEBUG_BUILD && debugParams.interiorHazeOnly,
    ktx,
    lightmap: manifest.lightmaps.includes(map),
    loadTexture,
    map,
    previewLayers: debugParams.skyCloudPreview,
    selections,
    terrainData
  };
  const world = await loadMapWorld(stack, worldDisposer, {
    ...worldInputs,
    shadowReceiver: projectedShadows.receiver
  });
  if (world instanceof Error) return fail(world);
  const { environment, interiors, statics, terrain } = world;

  const botModel = await loadBotModel(BOT_SHAPE_URL, ktx, lighting).catch(
    (error: unknown) =>
      error instanceof Error ? error : new MatchStartError(String(error))
  );
  if (botModel instanceof Error) return fail(botModel);
  built.push(() => {
    botModel.dispose();
  });
  const replicas = await loadMatchReplicas(
    content,
    setup.mapId,
    ktx,
    lighting
  ).catch((error: unknown) =>
    error instanceof Error ? error : new MatchStartError(String(error))
  );

  if (replicas instanceof Error) {
    return fail(replicas);
  }

  built.push(() => {
    replicas.dispose();
  });

  // The ambient dirigible movie and the `outdoorflash` static shapes (T-110), read from the map's data (T-194), and
  // the map's sun flare.
  const scenery = sceneryOf(mapEnvironment);
  if (scenery instanceof Error) return fail(scenery);
  // The map's precipitation (T-196): iceland's `Precipitation(Rainz)` (`iceland.mis:640`), none on world_1. Its drop
  // texture is the datablock's (`rain.webp`); a missing texture leaves the map without drops, it never stops the match.
  const precipitation: Precipitation[] = [];
  built.push(() => {
    for (const drops of precipitation) drops.dispose();
  });
  for (const { rule } of mapEnvironment.precipitation) {
    const dropTexture = await loadTexture(
      `/__dev/environment/${rule.dropTexture.split('/').pop() ?? ''}.webp`
    ).catch((error: unknown) =>
      error instanceof Error ? error : new MatchStartError(String(error))
    );
    if (dropTexture instanceof Error) {
      log.warn('precipitation texture unavailable', {
        map,
        message: dropTexture.message
      });
      continue;
    }
    if (rule.doCollision) {
      log.warn('precipitation collision is not drawn (T-196)', { map });
    }
    precipitation.push(createPrecipitation(rule, dropTexture));
  }
  // The mission area's wall (T-207, `bin:0x497cc0`): the selected map's `MissionArea`, not a fixed map's.
  const missionWall = readMissionWall(content, map);
  if (missionWall instanceof Error) {
    return fail(new MatchStartError(missionWall.message));
  }
  const sceneObjects = await loadMatchSceneObjects(ktx, lighting, {
    flare: mapEnvironment.flare,
    ...(missionWall === undefined ? {} : { missionWall }),
    scenery,
    sun: mapEnvironment.sun,
    visibleDistance: mapEnvironment.sky.visibleDistance
  }).catch((error: unknown) =>
    error instanceof Error ? error : new MatchStartError(String(error))
  );

  if (sceneObjects instanceof Error) {
    return fail(sceneObjects);
  }

  built.push(() => {
    sceneObjects.dispose();
  });

  // The map's foliage replicator (T-097): billboards of `foliage3` on world_1, placed on the terrain around the statics.
  // iceland has none (`iceland.mis:374`, an empty `SimGroup(Foliage)`).
  const replicator = mapEnvironment.foliage;
  const foliageFile =
    replicator === undefined
      ? undefined
      : selectedTexture(selections, `${replicator.foliageFile}.webp`);
  const foliageTexture =
    foliageFile === undefined
      ? undefined
      : await loadTexture(
          `/__dev/environment/${foliageFile.split('/').pop() ?? foliageFile}`
        ).catch((error: unknown) =>
          error instanceof Error ? error : new MatchStartError(String(error))
        );

  if (foliageTexture instanceof Error) {
    return fail(foliageTexture);
  }

  built.push(() => {
    foliageTexture?.dispose();
  });

  const foliage =
    replicator === undefined || foliageTexture === undefined
      ? undefined
      : await createFoliage(
          {
            heights: terrainData.heights,
            origin: placement.position,
            squareSize: placement.squareSize,
            // The replicator's ray meets each water block's surface (`WaterBlock::castRay`): world_3's kelp (T-236).
            water: mapEnvironment.waters.map((block) => ({
              max: [
                block.position[0] + block.scale[0],
                block.position[1] + block.scale[1]
              ],
              min: [block.position[0], block.position[1]],
              surface: block.position[2] + block.scale[2]
            }))
          },
          statics.group,
          foliageTexture,
          replicator
        );

  if (foliage instanceof Error) {
    return fail(foliage);
  }

  let activePreset = preset;
  if (DEBUG_BUILD && debugParams.preset === 'modern') {
    const next = resolve({ base: 'modern' }, {});
    if (
      !(next instanceof Error) &&
      pipeline.setFeatures(next.features) === undefined
    )
      activePreset = next;
  }
  // Debug look development (`features/tone-grade.ts`): the `tone` and `grade` levers on the Modern output. Loaded only in
  // a debug build; the match may end before the module arrives, so a closed match drops it.
  let toneGrade: Exclude<ReturnType<typeof createToneGrade>, Error> | undefined;
  let toneGradeClosed = false;
  if (DEBUG_BUILD) {
    void import('../render-kit/stack/features/tone-grade.ts').then((module) => {
      const created = module.createToneGrade(pipeline);
      if (created instanceof Error) {
        log.warn('tone and grade levers unavailable', {
          message: created.message
        });
      } else if (toneGradeClosed) {
        created.dispose();
      } else {
        toneGrade = created;
      }
    });
  }
  // The restart check's positive control (T-220): `?leak` makes each restart leak a mesh, an interval and a listener.
  let planted: ((target: Scene) => void) | undefined;
  const { leak } = debugParams;
  if (DEBUG_BUILD && leak !== null) {
    void import('../debug/planted-leak.ts').then((module) => {
      planted = module.plantLeak;
      module.plantFrameAllocation(scene, leak);
    });
  }
  const labels = createWorldLabels();
  // The original's name and health plate (T-109): the terrain the camera's line of sight can hit is its height field.
  const guiFont = await loadGuiFont();

  if (guiFont instanceof Error) {
    return fail(guiFont);
  }

  owned.font = guiFont;

  // The wind arrow (T-157): the original's 3D `windarrow.dts` drawn at the HUD's control rectangle. A missing converted
  // shape leaves the HUD without the arrow; it never stops the match.
  const windArrowShape = await createWindArrow();

  if (windArrowShape instanceof Error) {
    log.warn('wind arrow unavailable', { message: windArrowShape.message });
  } else {
    owned.windArrow = windArrowShape;
  }

  const windArrow = owned.windArrow;
  const windVelocity: [number, number, number] = [0, 0, 0];

  // The radar (T-160): `GuiRadarCtrl` drawn at the HUD's control rectangle from the original's bitmaps (dev only). A
  // missing bitmap leaves the HUD without it; it never stops the match.
  const radarBitmaps = await createRadar();

  if (radarBitmaps instanceof Error) {
    log.warn('radar unavailable', { message: radarBitmaps.message });
  } else {
    owned.radar = radarBitmaps;
  }

  const radar = owned.radar;

  /** Draws the radar over the frame: the camera's heading, the bots in range, the control bot skipped. */
  const drawRadar = (snapshot: RenderSnapshot) => {
    radar?.render(
      renderer,
      radarLayer,
      camera.matrixWorld.elements,
      snapshot.entities,
      snapshot.camera.follow,
      viewport
    );
  };

  /** Draws the arrow over the frame: the sky's wind velocity is the direction times the speed the server sent. */
  const drawWindArrow = (snapshot: RenderSnapshot) => {
    const { windDirection, windSpeed } = snapshot.hud;

    if (windArrow === undefined || windSpeed <= 0) {
      windLayer.hide();

      return;
    }

    windVelocity[0] = windDirection[0] * windSpeed;
    windVelocity[1] = windDirection[1] * windSpeed;
    windVelocity[2] = windDirection[2] * windSpeed;
    windArrow.render(
      renderer,
      windLayer,
      camera.matrixWorld.elements,
      windVelocity,
      viewport
    );
  };

  // One field for the match: the plates' occlusion test runs per plate per frame (T-158).
  const plateField = {
    heights: terrainData.heights,
    origin: placement.position,
    squareSize: placement.squareSize
  };
  const plates = createNameplates(
    guiFont,
    (from, to) => terrainBlocks(plateField, from, to),
    mapEnvironment.sky.visibleDistance
  );
  // The `Bot n` debug label stays only for `?debug&labels`, where it marks entity ids and teams.
  const debugLabels = debugPerformance && debugParams.labels;
  type EntityObject = {
    animator?: ReturnType<typeof createBotAnimator>;
    holder: Group;
    /** A field item's `ambient` thread through the clip sampler (T-330) and its clock in seconds (cell 0), set with the model. */
    itemSampler?: ClipSampler;
    itemTime?: Float64Array;
    /** A field item's `ambient` thread (T-145), set once its shape has loaded. */
    mixer?: AnimationMixer;
    /** A bot's plate id and the input its fields are written into each frame (T-158: no object per bot per frame). */
    plate?: { readonly id: string; readonly input: Mutable<PlateInput> };
    /** The `place` pass that last saw this entity (an integer epoch; `Set.clear` allocates a new table, T-330). */
    seen?: number;
    /** A bot's projected shadow slot (T-216), released with the entity. */
    shadow?: NonNullable<ReturnType<ProjectedShadows['acquire']>>;
    /** A projectile's shape from the effects (T-150), released with the entity. */
    shape?: NonNullable<ReturnType<SingleCannonEffects['acquireProjectile']>>;
    /** The holder's write methods: where the entity is and whether it is drawn (render-kit.md, "Shape templates and views"). */
    view: ShapeView;
  };
  const entities = new Map<number, EntityObject>();
  // The field-item shape (T-145), loaded on the first item: a model, or null once the dev server had no file for it.
  let itemShape:
    | Awaited<ReturnType<typeof loadItemModel>>
    | null
    | Promise<void>
    | undefined;
  // Weapon shapes, loaded on first use: a model, or null once the dev server had no file for it.
  const weaponModels = new Map<
    string,
    Awaited<ReturnType<typeof loadWeaponModel>> | null | Promise<void>
  >();
  const projectileGeometry = new SphereGeometry(0.5, 12, 8);
  const projectileMaterial = new MeshBasicNodeMaterial({
    color: PROJECTILE_COLOUR
  });
  projectileMaterial.colorNode = materialColor;

  // The original clears the viewport to the fog colour before the sky box (`Sky::renderObject`, `sky.cc:619`).
  scene.background = environment.background;
  scene.add(
    ...lighting.objects,
    terrain.mesh,
    statics.group,
    interiors.group,
    sceneObjects.group,
    ...(foliage === undefined ? [] : [foliage.mesh]),
    ...environment.objects,
    ...precipitation.map((drops) => drops.mesh)
  );
  // Shadows are off (`lighting.setShadows(false)` is the state it starts in); the roles are what they will do when on.
  lighting.register(terrain.mesh, { cast: true, receive: true });
  lighting.register(statics.group, { cast: true, receive: true });

  // Presentation settings the dev inspector may change (none is simulation state); the defaults are the shipped look.
  const presentation = {
    alpha: 0,
    interpolate: true,
    maxRenderDpr: preset.render.maxRenderDpr
  };

  /** Hides or shows every bot's holder, for the with/without comparison. */
  let botsVisible = true;
  let focus: null | number = null;
  let plateNameOverride: null | { id: number; text: string } = null;
  /** The camera `?debug&camera=` or `match.camera()` froze (T-096), in Torque coordinates; `null` follows the match. */
  let devCamera: DevCamera | null = null;
  /** The bot pose `?debug&pose=` or `match.pose()` holds (T-028), in Torque coordinates; `null` follows the match. */
  let devPose: DevPose | null = null;
  let viewport = bus.getState().viewport;
  /** The original's keyboard and mouse bindings (T-140). */
  const controls = createControls();
  /** The camera's head, orbit and third-person state (T-151, `scenes/match/camera-rig.ts`). */
  const rig = createCameraRig(cameraParams);
  rig.advance(1, false);
  const cameraPose: CameraPose = { forward: [0, 0, 0], position: [0, 0, 0] };
  const cameraScratch = {
    end: [0, 0, 0] as Vec3,
    far: [0, 0, 0] as Vec3,
    vec: [0, 0, 0] as Vec3
  };
  /** The horizontal FOV last given to the camera, in degrees. */
  let appliedHorizontal = MATCH_HORIZONTAL_FOV;
  const eyeTorque: Vec3 = [0, 0, 0];
  const eyeScene = new Vector3();
  /** The point the camera looks at, refilled by `placeCamera`. */
  const lookTarget = new Vector3();
  const centerTorque: Vec3 = [0, 0, 0];
  // A projectile's flight direction, refilled per projectile per frame (T-158).
  const flight: Vec3 = [0, 0, 0];
  // The rig inputs, refilled each frame (T-158).
  const chaseInput = { elevation: 0, eye: eyeTorque, pos: 0, yaw: 0 };
  const orbitInput = {
    center: centerTorque,
    distance: 0,
    elevation: 0,
    yaw: 0
  };
  let paused = false;
  // Frame time lives in cells, not captured `let`s: a double in a closure variable is a new heap number per write (T-340).
  /** The animation clock the water reads, in seconds: set once per frame so two draws in a test see the same water. */
  const clock = { seconds: 0 };
  /** The time block of the driver: the frame's milliseconds in, the tick fraction out (`fixed-loop.ts`). */
  const timeBlock = createTimeBlock();
  /** The latest frame alphas as a ring, so a frame pushes no array growth (T-330). */
  const alphas = new Float64Array(ALPHA_TRAIL);
  let alphaCount = 0;

  /** The recent frame alphas, oldest first (the debug seam only). */
  const recentAlphas = () => {
    const kept = Math.min(alphaCount, ALPHA_TRAIL);

    return Array.from(
      { length: kept },
      (_unused, index) => alphas[(alphaCount - kept + index) % ALPHA_TRAIL] ?? 0
    );
  };

  /** Entities by id, as the debug seam and the camera need them. */
  const holderOf = (id: number): Object3D | undefined =>
    entities.get(id)?.holder;

  // The match: a session, its driver and the input source. `restart` builds new ones.
  let session: SimSession | undefined;
  let driver:
    | Pick<
        ReturnType<typeof createMatchDriver>,
        'advanceBlock' | 'latest' | 'stats'
      >
    | undefined;
  let latest: RenderSnapshot | undefined;
  let failure: Error | undefined;
  // A match over the network: the rollback session and its driver exist once the opponent has joined.
  let netSession: NetSession | undefined;

  /** The pull-in ray over the running session's terrain and statics (`botzin_sim_cast_ray`). */
  const rayCast: RayCast = {
    /** The fraction at the first surface and its unit normal, written into `out` (`-1` and zeros for a miss). */
    into: (from, to, out) => {
      const active = session ?? netSession;

      if (active === undefined) {
        out[0] = -1;
        out[1] = 0;
        out[2] = 0;
        out[3] = 0;

        return;
      }

      active.castRayInto(from, to, out);
    }
  };

  /** The result cells of the calls below that read only the fraction: `t`, then the normal. */
  const rayOut = new Float64Array(4);
  /** The fraction of `from -> to` at the first terrain or static surface, `-1` for none (events and tests only). */
  const rayT = (from: Vec3, to: Vec3) => {
    rayCast.into(from, to, rayOut);

    return rayOut[0] ?? -1;
  };

  /** The footprint's ray over the running session's terrain alone (`botzin_sim_cast_terrain_ray`, T-185). */
  const terrainCast = {
    /** One component of the hit surface's normal. */
    normal: (from: Vec3, to: Vec3, axis: number) =>
      (session ?? netSession)?.castTerrainRayNormal(
        from[0],
        from[1],
        from[2],
        to[0],
        to[1],
        to[2],
        axis
      ) ?? 0,
    /** The fraction of the segment at the terrain, `-1` for a miss. */
    t: (from: Vec3, to: Vec3) =>
      (session ?? netSession)?.castTerrainRay(
        from[0],
        from[1],
        from[2],
        to[0],
        to[1],
        to[2]
      ) ?? -1
  };

  // The bots' footprints (T-185): the original's `footprint*.png` come from the dev server only (INV-ORIGINALS-002), so a
  // production build or a checkout without the converted images leaves none.
  const footprintTextures = import.meta.env.DEV
    ? Object.fromEntries(
        (
          await Promise.all(
            DECAL_TEXTURES.map(
              async (name) =>
                [
                  name,
                  await new TextureLoader()
                    .loadAsync(`/__dev/player/${name}.webp`)
                    .catch(() => undefined)
                ] as const
            )
          )
        ).filter(([, map]) => map !== undefined)
      )
    : {};
  const decals = createDecals(footprintTextures);
  const footprints = createFootprints({
    cast: terrainCast,
    hooks: { add: decals.add }
  });

  scene.add(decals.group);

  // The additive pass is shared by SingleCannon's particles and the world's emitters: each reports whether it has an additive
  // particle alive, and the pass runs when either does (T-225).
  let cannonAdditive = false;
  let worldEmitters: undefined | WorldEmitterSet;

  // SingleCannon's projectile, explosion, debris, splash and shake (T-150). Optional: a checkout without the converted
  // shapes and particle textures keeps the plain projectile ball and no explosion.
  const loadedEffects = await loadSingleCannonEffects({
    additive: {
      layer: ADDITIVE_LAYER,
      /** Remembers the cannon's state and runs the pass when either source has additive particles. */
      setActive: (alive: boolean) => {
        cannonAdditive = alive;
        pipeline.setAdditiveActive(
          alive || (worldEmitters?.additiveAlive() ?? false)
        );
      },
      setEnabled: pipeline.setExactAdditive
    },
    castRay: rayCast,
    ktx,
    lighting,
    wasm: sceneObjects.wasm,
    water: mapEnvironment.waters
  }).catch((error: unknown) =>
    error instanceof Error ? error : new MatchStartError(String(error))
  );
  const effects: SingleCannonEffects | undefined =
    loadedEffects instanceof Error ? undefined : loadedEffects;

  if (loadedEffects instanceof Error) {
    log.warn('SingleCannon effects not loaded', {
      message: loadedEffects.message
    });
  } else {
    scene.add(loadedEffects.group);
  }

  // The mission's `ParticleEmitterNode`s (T-225), drawn from the datablocks in the content. Optional like the effects: a
  // missing particle texture or module leaves the map without them.
  const emitterData = readWorldEmitters(content, map);

  if (emitterData instanceof Error) {
    log.warn('world emitters not read', { message: emitterData.message });
  } else if (emitterData.nodes.length > 0) {
    const loadedEmitters = await loadWorldEmitters({
      additive: { layer: ADDITIVE_LAYER },
      data: emitterData,
      /** Whether the exact additive accumulation is on. */
      exact: () => effects?.exactAdditive() ?? false,
      wasm: sceneObjects.wasm,
      waters: mapEnvironment.waters.map(({ position, scale }, index) => ({
        area: scale[0] * scale[1],
        /** The block's mesh, so the frame orders it among the emitters (`environment.tuning.waters` is in the same order). */
        drawable: environment.tuning.waters[index]?.mesh,
        surfaceZ: fluidRegion(position, scale).surfaceZ
      }))
    }).catch((error: unknown) =>
      error instanceof Error ? error : new MatchStartError(String(error))
    );

    if (loadedEmitters instanceof Error) {
      log.warn('world emitters not loaded', {
        message: loadedEmitters.message
      });
    } else {
      worldEmitters = loadedEmitters;
      scene.add(loadedEmitters.group);
    }
  }
  /** The wind the world emitters last drew with, Torque axes. */
  const emitterWind: [number, number, number] = [0, 0, 0];
  /** `worldEmitters.render`'s argument, refilled in place each frame (T-330). */
  const emitterFrame = { camera, wind: emitterWind };

  // The trajectory aid (`GuiTrajectoryHud`, T-156): the dots along the turn client's predicted shot, up to the room's ceiling.
  // Optional: the original's `reticle.png` comes from the dev server only (INV-ORIGINALS-002), so a production build or a
  // checkout without the converted HUD images draws none.
  const aid = import.meta.env.DEV
    ? await new TextureLoader()
        .loadAsync('/__dev/hud/reticle.png')
        .then(async (map) => {
          // The end marker's texture (`spotbitmap`, T-172); the aid still draws its dots without it.
          const spotMap = await new TextureLoader()
            .loadAsync('/__dev/hud/reticleSpot.png')
            .catch(() => undefined);

          return createTrajectoryAid({ map, spotMap });
        })
        .catch((error: unknown) => {
          log.warn('trajectory aid not loaded', {
            message: error instanceof Error ? error.message : String(error)
          });

          return undefined;
        })
    : undefined;
  /** The aid's path of the latest tick, filled by the module (80 samples of 8 floats). */
  const aidPath = new Float32Array(AID_MAX_SAMPLES * AID_SAMPLE_FLOATS);

  /** The aid's end record of the latest tick (hit, point, normal), filled by the module. */
  const aidEnd = new Float32Array(AID_END_FLOATS);

  if (aid !== undefined) {
    scene.add(aid.mesh);
  }

  /** The camera's mode over a shot: bot, flying projectile, impact point (`createCameraDirector`, T-167). */
  const director = createCameraDirector();
  /** What the rig reads of a snapshot, refilled in place. */
  const rigState = {
    follow: false,
    id: null as null | number,
    kind: 'bot' as 'bot' | 'other',
    mode: 'bot' as CameraMode,
    pitch: 0,
    start: { elevation: 0, yaw: 0 }
  };
  /** The mode with the turn of the snapshot it was computed from, read as one (T-188). */
  const modeReadout = createModeReadout();

  /** A networked client that does not hold the turn: its camera orbits the acting bot (T-178). */
  const waitingClient = (snapshot: RenderSnapshot) =>
    localClient !== null &&
    snapshot.hud.turnClient !== null &&
    snapshot.hud.turnClient !== localClient;

  /** The snapshot's entity with `id`, found by index so no closure or iterator is made per call (T-330). */
  const entityById = (snapshot: RenderSnapshot, id: number) => {
    const { entities: list } = snapshot;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < list.length; index += 1) {
      const candidate = list[index];

      if (candidate?.id === id) {
        return candidate;
      }
    }

    return undefined;
  };

  /**
   * What the rig reads of a snapshot: the followed entity and, for a bot, its aim elevation. A projectile starts the
   * orbit along its own orientation, pitched by `cameraRotOffset` (`bin:0x47a473`); after its removal the camera holds
   * that point until the next turn (`createCameraDirector`).
   */
  const rigTarget = (snapshot: RenderSnapshot) => {
    const id = snapshot.camera.follow;
    const entity = id === null ? undefined : entityById(snapshot, id);
    const projectile = entity?.kind === 'projectile';

    if (entity !== undefined && projectile) {
      director.markSim(
        entity.curr.position[0],
        entity.curr.position[1],
        entity.curr.position[2]
      );
    }

    // The sim names the item `endTurn` spawned as the followed entity until `nextTurn` (`camera.follow`, T-170).
    const mode = director.update(
      projectile && id !== null ? id : -1,
      snapshot.hud.phase,
      entity?.kind === 'item' && id !== null ? id : -1,
      waitingClient(snapshot)
    );

    rigState.mode = mode;
    // Recorded with the mode so a readout never pairs it with a newer snapshot's turn (T-188: `received` replaces
    // `latest` between draws).
    modeReadout.record(mode, snapshot.hud.phase, snapshot.hud.turnClient);

    if (mode === 'bot') {
      rigState.id = id;
      rigState.kind = 'bot';
      rigState.pitch = entity?.curr.pitch ?? 0;

      return rigState;
    }

    rigState.id = mode === 'botOrbit' ? id : director.heldId();
    rigState.follow = mode !== 'point';
    rigState.kind = 'other';
    rigState.pitch = 0;

    if (entity !== undefined && mode === 'botOrbit' && entity.kind === 'bot') {
      // The bot's eye rotation plus its `cameraRotOffset` (`player.cs:736`): measured `mRot.x` -0.2499 = -aim 0.35 + 0.1.
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation =
        entity.curr.pitch - cameraParams.botOrbitRotPitch;
    } else if (entity !== undefined && mode === 'item') {
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation = entity.curr.pitch - cameraParams.itemRotPitch;
    } else if (entity !== undefined && projectile) {
      rigState.start.yaw = entity.curr.yaw;
      rigState.start.elevation = entity.curr.pitch - cameraParams.orbitRotPitch;
    }

    return rigState;
  };

  /** Mouse look of one tick: the head, the orbit angles, and what the simulation gets (`CameraRig.route`). */
  const routeLook = (
    snapshot: RenderSnapshot,
    sample: { readonly pitch: number; readonly yaw: number }
  ) => rig.route(rigTarget(snapshot), sample, controls.view().freeLook);

  let netDriver: ReturnType<typeof createNetDriver> | undefined;
  let netLink: ReturnType<typeof createNetLink> | undefined;
  /** Whether this page wrote the active-match record and has not cleared it yet. */
  let recordActive = false;
  let netStatus: 'failed' | 'left' | 'local' | 'playing' | 'waiting' =
    room.kind === 'local' ? 'local' : 'waiting';
  let localClient: null | number = null;
  let opponent: string | undefined;
  // Chat over the net link, kill lines, the lag icon and the crosshair feeds (T-180).
  const camDir = new Vector3();
  const hudFeeds = createHudWiring({
    /** The bot datablock's collision box (`armor.boundingBox` of the content). */
    boundingBox: (defId) =>
      (
        content as {
          bots: Record<
            string,
            { armor?: { boundingBox?: [number, number, number] } }
          >;
        }
      ).bots[defId]?.armor?.boundingBox,
    /** The camera ray in Torque coordinates (scene `(x, y, z)` is Torque `(x, -z, y)`). */
    camera: () => {
      camera.getWorldDirection(camDir);

      return {
        direction: [camDir.x, -camDir.z, camDir.y],
        origin: [camera.position.x, -camera.position.z, camera.position.y],
        range: mapEnvironment.sky.visibleDistance
      };
    },
    chat,
    /** Supplies controls to the match layer. */
    controls: () => controls.view(),
    local: room.kind === 'local',
    /** Supplies local client to the match layer. */
    localClient: () => localClient,
    /** Supplies now to the match layer. */
    now: () => performance.now(),
    /** Supplies random to the match layer. */
    random: () => Math.random() * 100,
    /** Supplies send reliable to the match layer. */
    sendReliable: (bytes) => netLink?.sendReliable(bytes) ?? false,
    /** Supplies since last received ms to the match layer. */
    sinceLastReceivedMs: () => netLink?.sinceLastReceivedMs() ?? null,
    /** The session's terrain and static ray cast. */
    terrainT: (from, to) =>
      rayT(from as [number, number, number], to as [number, number, number])
  });
  const matchHudFeed = createMatchHudFeed({ bus, hudFeed: hudFeeds.onTick });
  const netEvents: {
    botId: null | number;
    event: GameEvent;
    id: number;
    kind: string;
    tick: number;
  }[] = [];

  /** The match's sound (T-079): starts the sounds of the snapshot's events; the dev route serves the files. */
  // The mission's emitters and music come from its own data (`environments.<map>`, T-221), for every map.
  const missionSounds = readMissionSounds(content, map);

  if (missionSounds instanceof Error) {
    // A mission whose sound data cannot be read plays silently (owner, 2026-11-11); the match still starts.
    log.warn('mission sounds unreadable', { message: missionSounds.message });
  }

  const sound = createMatchAudio({
    mission: missionSounds instanceof Error ? null : missionSounds,
    // The bots' water sounds test the map's own `WaterBlock`s (T-224); a map with none has no water to be in.
    water:
      mapEnvironment.waters.length === 0
        ? null
        : createWaterVolume(mapEnvironment.waters)
  });

  // The map's `Lightning` (T-203): swamp's and deadcolony's `Lightning(LightBoltz)`, none on world_1. The strikes are
  // presentation driven by the match seed and the sim tick (`packages/sim/src/lightning.rs`); the ray that ends a bolt
  // is `processEvent`'s over the session's terrain and statics, and the map's water.
  const lightnings: Lightning[] = [];
  const lightningWater =
    mapEnvironment.waters.length === 0
      ? undefined
      : createWaterVolume(mapEnvironment.waters);
  const lightningFrom: [number, number, number] = [0, 0, 0];
  const lightningTo: [number, number, number] = [0, 0, 0];
  const lightningCrossing: [number, number, number] = [0, 0, 0];
  /** `z` where a vertical segment first meets a static, the terrain or water, else the terrain's height, else 0. */
  const lightningGround = (
    x: number,
    y: number,
    top: number,
    bottom: number
  ) => {
    lightningFrom[0] = x;
    lightningFrom[1] = y;
    lightningFrom[2] = top;
    lightningTo[0] = x;
    lightningTo[1] = y;
    lightningTo[2] = bottom;
    const fraction = rayT(lightningFrom, lightningTo);
    let ground = fraction >= 0 ? top + (bottom - top) * fraction : Number.NaN;

    if (
      lightningWater?.surfaceCrossing(
        lightningFrom,
        lightningTo,
        lightningCrossing
      ) === true &&
      (Number.isNaN(ground) || lightningCrossing[2] > ground)
    ) {
      ground = lightningCrossing[2];
    }
    if (!Number.isNaN(ground)) {
      return ground;
    }
    // `findHeight`: the terrain below the box, 0 outside it.
    lightningTo[2] = -10_000;
    const below = terrainCast.t(lightningFrom, lightningTo);

    return below >= 0 ? top + (-10_000 - top) * below : 0;
  };
  /** Builds one `Lightning` over `rule` and adds it to the scene; `undefined` when the module cannot make its buffers. */
  const makeLightning = (rule: LightningDesc) => {
    const bridge = sim.createLightningBridge(RECORDS_PER_STRIKE);

    if (bridge instanceof Error) {
      log.warn('lightning unavailable', { map, message: bridge.message });

      return undefined;
    }
    const strikes = createLightning({
      bridge,
      groundAt: lightningGround,
      /** The thunder through the match's audio, at the strike's place (`bin:0x502690`). */
      onThunder: (cue) => {
        sound.playOneShot(cue.profile, cue.delaySeconds, cue.position);
      },
      rule,
      seed,
      /** The bot the strike ends on, read from the session's state on the tick that fires it (T-235). */
      target: (index, out) =>
        (session ?? netSession)?.lightningTarget(
          bridge.ruleBuffer,
          seed,
          index,
          out
        ) ?? false
    });

    scene.add(strikes.mesh);
    lightnings.push(strikes);

    return strikes;
  };
  for (const rule of mapEnvironment.lightning) {
    makeLightning(rule);
  }

  // The blimp's engine loop: the movie's `PlayAudio(0, SFX_Dirigible)` key (tick 4 of `dirigible2.mv`, tick 1 of
  // `dirigible8.mv`), a 3D sound that follows the actor (`script:base/server/audioProfiles.cs:132`, T-110, T-194).
  if (sceneObjects.engineSoundDelayMs !== undefined) {
    sound.trackLoop({
      delayMs: sceneObjects.engineSoundDelayMs,
      /** The blimp's place now, which the engine loop follows. */
      position: () => sceneObjects.blimpPosition(),
      profile: 'SFX_Dirigible'
    });
  }

  /** Sends a tick's report to the HUD through the bus, and its events to the log and the test seam. */
  const onTick = (report: TickReport) => {
    sound.handleTick(report);
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < lightnings.length; index += 1) {
      lightnings[index]?.onTick(report.snapshot.tick);
    }
    effects?.onTick(report.snapshot, report.events);
    footprints.onTick(report.snapshot);
    if (aid !== undefined) {
      const active = session ?? netSession;
      const dots = active?.trajectory(aidPath) ?? 0;

      active?.trajectoryEnd(aidEnd);
      aid.upload(
        aidPath,
        dots,
        effectiveCeiling(
          report.snapshot.hud.maxTrajectory,
          trajectoryAidParams.ceilingOverride
        ),
        aidEnd
      );
    }
    // One scratch `MatchHud` per match, copied by the bus only when a drawn value changed (T-331 `match-hud-feed.ts`): the
    // spread of `toMatchHud` and the feed made two objects per tick.
    matchHudFeed.tick(report, controls.view().playerList);

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < report.events.length; index += 1) {
      const entry = report.events[index];

      if (entry === undefined) {
        continue;
      }

      const { event, id, tick } = entry;

      log.debug('game event', { event: event.kind, id, tick });
      inspector?.log('info', `botzin: tick ${String(tick)} ${event.kind}`);
      netEvents.push({
        botId: 'botId' in event ? event.botId : null,
        event,
        id,
        kind: event.kind,
        tick
      });

      if (netEvents.length > EVENT_TRAIL) {
        netEvents.shift();
      }
    }
  };

  /** Publishes the rollback session's status and counters to the network panel. */
  const publishNet = () => {
    if (netStatus === 'local') {
      return;
    }

    const stats = netSession?.stats();

    bus.dispatch({
      net: {
        client: localClient,
        confirmedTick: stats?.confirmedTick ?? 0,
        delay: stats?.delay ?? 0,
        desync: (stats?.desyncTick ?? 0) > 0,
        predicted: stats?.predicted ?? 0,
        rollbacks: stats?.rollbacks ?? 0,
        stalls: stats?.stalls ?? 0,
        status: netStatus
      },
      type: 'net/update'
    });
  };

  /**
   * Takes an entity's holder out of the match: the lighting forgets it, the renderer frees the render objects (and their
   * uniform buffers) of its meshes, and the scene drops it. A discarded mesh never gets a `dispose` of its own, and
   * `renderer.dispose()` is the only other thing that frees them (T-220: +12 uniform buffers per restart, and one set per
   * projectile and item that left the snapshot). Shared geometry, materials and textures stay: the templates own them.
   */
  const releaseHolder = (holder: Group) => {
    lighting.unregister(holder);
    holder.traverse((node) => {
      if ('isMesh' in node) {
        node.dispatchEvent({ type: 'dispose' } as never);
      }
    });
    holder.removeFromParent();
  };

  /** Frees the previous session and every entity object. */
  const stopMatch = () => {
    session?.free();
    session = undefined;
    driver = undefined;

    for (const { holder, shadow, shape } of entities.values()) {
      shadow?.release();
      shape?.release();
      releaseHolder(holder);
    }

    entities.clear();
    effects?.reset();
    worldEmitters?.reset();
    decals.reset();
    footprints.reset();
    labels.dispose();
    plates.dispose();
  };

  /** Starts a match: a new session over the same content, a driver, and the first snapshot. */
  const startMatch = () => {
    const created = sim.createSession({
      content: contentText,
      setup: JSON.stringify(setup),
      shapes: shapeBlob,
      terrain: terrainFile
    });

    if (created instanceof Error) {
      return created;
    }

    session = created;
    // The replicated shapes (T-264): placed by the simulation's rule, the same on every start, so drawn once.
    if (replicas.any) {
      const drawn = replicas.draw(created.replicas());

      if (drawn instanceof Error) {
        return drawn;
      }

      if (drawn?.group.parent === null) {
        scene.add(drawn.group);
      }
    }

    const inputs: InputSource = createInputSource({
      clientIds: clientIdsOf(setup),
      controls,
      look: routeLook,
      script: script
        ? createFireScript({
            aim,
            holdTicks: 10,
            idleTurns: idle,
            shots,
            /** T-153: the aim reads the trajectory aid's path of the bot it charges. */
            trajectory: (buffer) => session?.trajectory(buffer) ?? 0
          })
        : undefined
    });

    driver = createMatchDriver({
      inputs,
      keys,
      onTick,
      session: created
    });

    const first = driver.latest();

    if (first instanceof Error) {
      return first;
    }

    latest = first;

    return undefined;
  };

  // Everything built since the GUI font, for a start that fails below.
  built.push(
    () => {
      projectileGeometry.dispose();
      projectileMaterial.dispose();
    },
    () => {
      decals.dispose();
    },
    () => {
      worldEmitters?.dispose();
    },
    () => {
      effects?.dispose();
    },
    () => {
      aid?.dispose();
    },
    () => {
      hudFeeds.dispose();
    },
    () => {
      sound.dispose();
    },
    () => {
      for (const strikes of lightnings) strikes.dispose();
    }
  );

  const started = room.kind === 'local' ? startMatch() : undefined;

  if (started !== undefined) {
    return fail(started);
  }

  /** Gives a field item its model, now or when the first load ends (a failed load leaves the holder empty). */
  const dressItem = (object: {
    holder: Group;
    itemSampler?: ClipSampler;
    itemTime?: Float64Array;
    mixer?: AnimationMixer;
  }) => {
    if (itemShape === undefined) {
      itemShape = loadItemModel(
        '/__dev/itempack_g2.ktx2.glb',
        ktx,
        lighting
      ).then(
        (model) => {
          itemShape = model;

          for (const found of entities.values()) {
            if (found.holder.userData.fieldItem === true) {
              dressItem(found);
            }
          }
        },
        () => {
          itemShape = null;
        }
      );
    }

    if (
      itemShape === null ||
      itemShape instanceof Promise ||
      object.itemTime !== undefined
    ) {
      return;
    }

    const made = itemShape.create();

    object.holder.add(made.holder);
    object.mixer = made.mixer;
    object.itemSampler = made.sampler;
    object.itemTime = new Float64Array(1);
  };

  /** Makes the object for an entity the snapshot introduces: a bot model with a label, a projectile ball or an item. */
  const createEntity = (entity: EntityView): EntityObject => {
    if (entity.kind === 'item') {
      const holder = new Group();
      const object: EntityObject = { holder, view: createShapeView(holder) };

      holder.userData.fieldItem = true;
      markFogOrigin(holder);
      scene.add(holder);
      lighting.register(holder, { cast: true, receive: true });
      dressItem(object);

      return object;
    }

    if (entity.kind === 'projectile') {
      const holder = new Group();
      // SingleCannon's own shape (`projectile.dts`, T-150); another weapon, or no effects, keeps the plain ball.
      const shape =
        effects !== undefined && entity.defId === EFFECT_WEAPON
          ? effects.acquireProjectile()
          : undefined;

      if (shape === undefined) {
        holder.add(new Mesh(projectileGeometry, projectileMaterial));
      }
      // `Projectile::renderObject` fogs the shape by its origin's distance (`bin:0x4b3be0`, `world-fog-shapes.ts`).
      markFogOrigin(holder);
      scene.add(holder);
      lighting.register(holder, { cast: true, receive: false });

      const view = createShapeView(holder);

      return shape === undefined ? { holder, view } : { holder, shape, view };
    }

    const bot = botModel.create();
    const { holder } = bot;

    // `Player::renderObject` and `renderMountedImage` fog the player and its weapon by the player origin's distance
    // (`bin:0x4a77b0`, `bin:0x4a7250`, `world-fog-shapes.ts`).
    markFogOrigin(holder);
    scene.add(holder);
    lighting.register(holder, { cast: true, receive: true });

    // `Player` casts the stock projected shadow (`mGenerateShadow`, `bin:0x4a30b0`); its mounted weapon is drawn into the
    // same bitmap (`shapeBase.cc:2577-2590`).
    const shadow =
      botShadowBounds === undefined
        ? undefined
        : projectedShadows.acquire(holder, {
            bounds: botShadowBounds,
            nodeOffset: shadowNodeOffset(bot),
            radius: SHAPE_FACTS.bot01.radius,
            smallestVisibleSize: SHAPE_FACTS.bot01.smallestVisibleSize
          });

    if (debugLabels) {
      labels.add(
        `bot-${String(entity.id)}`,
        `Bot ${String(entity.team ?? '?')}`,
        holder
      );
    }

    return {
      animator: createBotAnimator(bot, content),
      holder,
      ...(shadow === undefined ? {} : { shadow }),
      view: bot.view
    };
  };

  // The bounds of `Bot01Shape` the shadow box is sized by (`Shadow::setRadius`, T-216).
  const botShadowBounds = shapeBoundsOf(BOT_SHAPE_URL);

  /**
   * The travel of the player's `shadowNode`, `Bip01 Pelvis` (`player.cc:327`), in the ground plane, against its default
   * translation (`shapeBase.cc:2551-2562`): the shadow's centre follows the pelvis as the body moves. `HYPOTHESIS`: the
   * bones carry the node's local translation in Torque axes, as the animator writes it, and the pelvis' parent adds none.
   */
  const shadowNodeOffset = (bot: ReturnType<typeof botModel.create>) => {
    const index = bot.bones.findIndex(
      (node) => node !== undefined && /^Bip01[ _]Pelvis$/u.test(node.name)
    );
    const pelvis = bot.bones[index];
    const rest = bot.rig?.restTranslation;

    // The animator writes each bone's `matrix` only (T-329: `position` is an accessor over `matrix.elements[12..14]`), so the
    // translation is read from the elements: the same numbers without an accessor call.
    return (out: [number, number]) => {
      if (pelvis === undefined || rest === undefined) {
        out[0] = 0;
        out[1] = 0;

        return;
      }

      out[0] = pelvis.matrix.elements[12] - (rest[index * 3] ?? 0);
      out[1] = pelvis.matrix.elements[13] - (rest[index * 3 + 1] ?? 0);
    };
  };

  /** The weapon shape of a mounted-weapon key once it is loaded; the first request starts the load. */
  const weaponModelFor = (mounted: null | string) => {
    const image = weaponImageOf(mounted);

    if (!manifest.weapons || mounted === null || image === undefined) {
      return undefined;
    }

    const known = weaponModels.get(mounted);

    if (known === undefined) {
      weaponModels.set(
        mounted,
        loadWeaponModel(
          `/__dev/${image.shape}/weapon.ktx2.glb`,
          ktx,
          lighting
        ).then(
          (model) => {
            weaponModels.set(mounted, model);
          },
          () => {
            weaponModels.set(mounted, null);
          }
        )
      );
    }

    return known instanceof Promise || known === null ? undefined : known;
  };

  /** The weapon shape an entity mounts once it is loaded; the first request starts the load. */
  const weaponModelOf = (entity: EntityView) =>
    weaponModelFor(entity.mountedWeapon);

  /** The ids this frame's snapshot holds, kept between frames so `place` allocates no set. */
  let placeEpoch = 0;
  /** The frame's blend fraction (`1` when interpolation is off), in a cell so no branch merges a double (a tagged phi in Maglev code, T-330). */
  const blendCell = new Float64Array(1);
  /** The look pitch and tick fraction `animator.syncFromCells` reads, so no double is passed to the call (T-330). */
  const syncInputs = new Float64Array(2);
  const poseScratch = createPoseScratch();
  /** The interpolated transform `place` hands each entity's view (`TRANSFORM_*` slots, Torque axes). */
  const transformCells = new Float64Array(TRANSFORM_STRIDE);
  /** Drops the entity object of an id the latest snapshot no longer holds (`place`'s second pass). */
  const dropIfGone = (object: EntityObject, id: number) => {
    if (object.seen !== placeEpoch) {
      object.shadow?.release();
      object.shape?.release();
      releaseHolder(object.holder);
      labels.remove(`bot-${String(id)}`);
      plates.remove(`bot-${String(id)}`);
      entities.delete(id);
    }
  };
  /** Moves every entity object to `lerp(prev, curr, alpha)` of the snapshot, and drops the ones that left it. */
  const place = (snapshot: RenderSnapshot) => {
    placeEpoch += 1;
    blendCell[0] = snapshot.alpha;
    if (!presentation.interpolate) {
      blendCell[0] = 1;
    }

    const list = snapshot.entities;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < list.length; index += 1) {
      const entity = list[index];

      if (entity === undefined) {
        continue;
      }

      const object = entities.get(entity.id) ?? createEntity(entity);

      entities.set(entity.id, object);
      object.seen = placeEpoch;

      presentation.alpha = snapshot.alpha;

      poseScratch.alpha = blendCell[0];

      const pose = blendPoseInto(poseScratch, entity.prev, entity.curr);
      transformCells[TRANSFORM_X] = pose.position[0];
      transformCells[TRANSFORM_Y] = pose.position[1];
      transformCells[TRANSFORM_Z] = pose.position[2];
      transformCells[TRANSFORM_YAW] = pose.yaw;
      object.view.setTransform(transformCells, 0);
      if (object.shape !== undefined) {
        // `createOrientFromDir(velocity)`: the shape flies nose first (`Projectile::interpolateTick`).
        const flat = Math.cos(pose.pitch);

        flight[0] = -Math.sin(pose.yaw) * flat;
        flight[1] = Math.cos(pose.yaw) * flat;
        flight[2] = Math.sin(pose.pitch);
        object.shape.place(pose.position, flight);
      }
      syncInputs[SYNC_PITCH] = pose.pitch;
      syncInputs[SYNC_ALPHA] = blendCell[0];
      object.animator?.syncFromCells(entity, syncInputs, weaponModelOf(entity));

      if (devPose?.bot === entity.id) {
        applyDevPose(object, devPose);
      } else {
        object.animator?.pin(undefined);
      }

      // A field item is drawn once its fade-in has begun (`startFade`, T-145); the fade itself is not drawn.
      // A bot is drawn until `Destroyed` (`renderWhenDestroyed = 0`, `player.cs:753`); a dead one keeps its body action.
      object.view.setVisible(
        (entity.life === 'alive' ||
          (entity.kind === 'bot' && entity.life === 'dead')) &&
          (entity.kind === 'bot'
            ? botsVisible
            : entity.kind === 'item'
              ? entity.opacity > 0
              : true)
      );

      if (entity.kind === 'bot') {
        // The plate text is the snapshot's shape name (T-114), not a renderer constant. The id and the input are the
        // entity's own, refilled in place (T-158).
        object.plate ??= {
          id: `bot-${String(entity.id)}`,
          input: { anchor: object.holder, ...plateFields(entity) }
        };
        const { input } = object.plate;

        plateFieldsInto(input, entity);
        input.anchor = object.holder;
        if (import.meta.env.DEV && plateNameOverride?.id === entity.id) {
          input.text = plateNameOverride.text;
        }
        plates.set(object.plate.id, input);
      }
    }

    // `forEach` with a callback made once: a `for of` over the map makes an iterator and an entry array per entity.
    entities.forEach(dropIfGone);
  };

  /** Holds a bot at a dev pose: its place, its heading and the positions of its root and image threads (T-028). */
  const applyDevPose = (
    object: { animator?: ReturnType<typeof createBotAnimator>; holder: Group },
    placed: DevPose
  ) => {
    const [x, y, z] = toScene(placed.position);

    object.holder.position.set(x, y, z);
    object.holder.rotation.y = placed.yaw;
    object.animator?.pin({
      imagePosition: placed.imagePosition,
      ...(placed.imageScale === undefined
        ? {}
        : { imageScale: placed.imageScale }),
      ...(placed.imageSequence === undefined
        ? {}
        : { imageSequence: placed.imageSequence }),
      ...(placed.imageState === undefined
        ? {}
        : { imageState: placed.imageState }),
      ...(placed.pitch === undefined ? {} : { pitch: placed.pitch }),
      rootPosition: placed.rootPosition,
      rootSequence: placed.rootSequence
    });
  };

  /** Puts the three.js camera at a Torque pose. */
  const placeCamera = (pose: CameraPose) => {
    // Torque `(x, y, z)` to scene `(x, z, -y)`, as `toScene`, without its array.
    const px = pose.position[0];
    const py = pose.position[2];
    const pz = -pose.position[1];

    // WHY: field stores and `lookAt(Vector3)`, not `set(a, b, c)`/`lookAt(a, b, c)`: a call that is not inlined boxes each double (T-330).
    camera.up.set(0, 1, 0);
    camera.position.x = px;
    camera.position.y = py;
    camera.position.z = pz;
    lookTarget.x = px + pose.forward[0];
    lookTarget.y = py + pose.forward[2];
    lookTarget.z = pz - pose.forward[1];
    // `camera.lookAt` on numbers: three's call boxes doubles per frame (`camera-look.ts`, bit-identical).
    lookCameraAt(camera, lookTarget);
  };

  /** Writes the world position of a bot holder's `Eye` node (its render eye transform) into `eyeTorque`. */
  const eyeOf = (holder: Object3D) => {
    const eye = holder.getObjectByName('Eye') ?? holder;

    // The caller has updated the holder's matrices (`updateMatrixWorld(true)`), so the world position is the matrix's.
    eyeScene.setFromMatrixPosition(eye.matrixWorld);
    // `sceneToTorque` without its arrays: scene `(x, y, z)` is Torque `(x, -z, y)`.
    eyeTorque[0] = eyeScene.x;
    eyeTorque[1] = -eyeScene.z;
    eyeTorque[2] = eyeScene.y;
  };

  /**
   * The match camera. A bot is followed by the own-turn chase camera (`ShapeBase::getCameraTransform`, `bin:0x4bcc30`):
   * behind the eye along the eye's aim, pulled in by a ray, or the eye itself in first person. A projectile is followed
   * by the orbit camera. The debug `focus` keeps its fixed offset. The horizontal FOV is 90 degrees, or the zoomed
   * `CurrentFOV` while first person is held (`setFirstPerson`, `default.bind.cs:253`).
   */
  const frameCamera = (snapshot: RenderSnapshot) => {
    if (devCamera !== null) {
      applyDevCamera(camera, devCamera);

      return;
    }

    const target = focus === null ? rigTarget(snapshot) : undefined;
    const holder =
      target?.mode === 'point'
        ? undefined
        : holderOf(focus ?? snapshot.camera.follow ?? -1);

    // An item that vanished (picked up) keeps its last centre until `nextTurn`, like the point.
    if (
      holder === undefined &&
      target?.mode !== 'point' &&
      target?.mode !== 'item'
    ) {
      return;
    }

    const view = controls.view();
    // `e` does nothing for a waiting client (T-178, `HYPOTHESIS` for the zoom: no bot is controlled).
    const horizontal =
      view.firstPerson && !waitingClient(snapshot)
        ? view.fov
        : MATCH_HORIZONTAL_FOV;

    // Set on a change only, so the Inspector's camera field (a dev tool) keeps a value it sets.
    if (horizontal !== appliedHorizontal) {
      appliedHorizontal = horizontal;
      camera.fov = verticalFov(horizontal, camera.aspect);
      camera.updateProjectionMatrix();
    }

    if (focus !== null && holder !== undefined) {
      camera.position.copy(holder.position).add(CAMERA_OFFSET);
      camera.lookAt(
        holder.position.x,
        holder.position.y + LOOK_HEIGHT,
        holder.position.z
      );

      return;
    }

    if (target === undefined) {
      return;
    }

    if (target.kind === 'bot' && holder !== undefined) {
      holder.updateMatrixWorld(true);
      eyeOf(holder);
      // spec: docs/research/hud-allocation.md (T-331 `rig.sample`: the readouts in one Float64Array, no boxed returns)
      rig.sampleInput.alpha = snapshot.alpha;

      const cells = rig.sample();

      chaseInput.elevation = cells[SAMPLE_EYE_ELEVATION] ?? 0;
      chaseInput.pos = cells[SAMPLE_POS] ?? 0;
      chaseInput.yaw = holder.rotation.y + (cells[SAMPLE_HEAD_YAW] ?? 0);
      thirdPersonPose(
        cameraParams,
        rayCast,
        cameraScratch,
        chaseInput,
        cameraPose
      );
      // `renderFirstPerson = "0"` (`player.cs:582`): the controlled bot is not drawn from its own eye.
      holder.visible &&= cells[SAMPLE_POS] !== 0;
    } else {
      if (holder !== undefined) {
        // `Camera::processTick`: the centre is the orbited object's render eye transform (stock `camera.cc:198`).
        if (target.mode === 'botOrbit') {
          holder.updateMatrixWorld(true);
          eyeOf(holder);
          director.remember(eyeTorque[0], eyeTorque[1], eyeTorque[2]);
        } else if (target.mode === 'object' || target.mode === 'item') {
          director.remember(
            holder.position.x,
            -holder.position.z,
            holder.position.y
          );
        }
      }

      centerTorque[0] = director.center[0];
      centerTorque[1] = director.center[1];
      centerTorque[2] = director.center[2];
      rig.sampleInput.alpha = snapshot.alpha;

      const cells = rig.sample();

      orbitInput.elevation = cells[SAMPLE_ORBIT_ELEVATION] ?? 0;
      orbitInput.yaw = cells[SAMPLE_ORBIT_YAW] ?? 0;
      // `max - min` of the orbited object's datablock: the bot (player.cs:586), an item (item.cs:182), the projectile.
      orbitInput.distance =
        target.mode === 'botOrbit'
          ? cameraParams.botMaxDist - cameraParams.botMinDist
          : target.mode === 'item'
            ? cameraParams.itemMaxDist - cameraParams.itemMinDist
            : cameraParams.orbitMaxDist - cameraParams.orbitMinDist;
      orbitPose(cameraParams, rayCast, cameraScratch, orbitInput, cameraPose);
    }

    placeCamera(cameraPose);

    // An explosion shakes the control object's render transform only in first person (`Player::interpolateTick`,
    // `player.cc:1176`: `connection->isFirstPerson()`, `mCameraPos == 0`), so a chase camera does not shake.
    if (target.kind === 'bot' && rig.pos() === 0) {
      effects?.applyShake(camera);
    }
  };

  /** Sets or clears the frozen dev camera from its parameter text; a bad text is returned and changes nothing. */
  const setDevCamera = (value: null | string) => {
    if (value === null) {
      devCamera = null;
      applyMatchFov(camera);

      return null;
    }

    const parsed = parseDevCamera(value);

    if (parsed instanceof Error) {
      return parsed;
    }

    devCamera = parsed;

    return null;
  };

  if (debugPerformance) {
    const requested = debugParams.camera;
    const refused = requested === null ? null : setDevCamera(requested);

    if (refused !== null) {
      log.warn('camera parameter ignored', { reason: refused.message });
    }
  }

  /** Sets or clears the held bot pose from its parameter text; a bad text is returned and changes nothing. */
  const setDevPose = (value: null | string) => {
    if (value === null) {
      devPose = null;

      return null;
    }

    const parsed = parseDevPose(value);

    if (parsed instanceof Error) {
      return parsed;
    }

    devPose = parsed;

    return null;
  };

  if (debugPerformance) {
    const requested = debugParams.pose;
    const refused = requested === null ? null : setDevPose(requested);

    if (refused !== null) {
      log.warn('pose parameter ignored', { reason: refused.message });
    }
  }

  /** Resizes the backing store and camera to the device size the viewport tracker measured. */
  const applyViewport = () => {
    viewport = bus.getState().viewport;

    if (viewport.deviceWidth === 0 || viewport.deviceHeight === 0) {
      return;
    }

    const renderScale = Math.min(1, presentation.maxRenderDpr / viewport.dpr);
    renderer.setSize(
      Math.round(viewport.deviceWidth * renderScale),
      Math.round(viewport.deviceHeight * renderScale),
      false
    );
    camera.aspect = viewport.deviceWidth / viewport.deviceHeight;
    applyMatchFov(camera);
    appliedHorizontal = MATCH_HORIZONTAL_FOV;
    labels.setPixelRatio(viewport.dpr);
  };

  /** The camera and drawing width the scene objects' sun flare is sized from (`dglGetPixelScale`, T-110). */
  const flareView: {
    camera: typeof camera;
    drawingWidth: number;
    eye: undefined | Vector3;
    lineOfSight: (
      from: [number, number, number],
      to: [number, number, number]
    ) => boolean;
  } = {
    camera,
    drawingWidth: 0,
    eye: undefined,
    /** `fxSunLight::TestLOS` (`bin:0x5001a0`): the eye-to-sun ray over terrain and statics is clear when it hits nothing (T-289). */
    lineOfSight: (from, to) => {
      rayCast.into(from, to, rayOut);

      return (rayOut[0] ?? -1) < 0;
    }
  };
  /** The control object's eye in scene axes, refilled each frame for the mission wall (T-207). */
  const controlEye = new Vector3();
  /** {@link flareView} refilled for this frame (T-158: one object for the match). */
  const sceneView = (snapshot: RenderSnapshot) => {
    // The mission wall measures from the control object's eye (`bin:0x4085f3`: `getCameraTransform` with no `pos`), not
    // from the render camera. The control object is the followed bot; with none (a projectile or point camera) the
    // wall falls back to the camera (`HYPOTHESIS`: a projectile's eye is its own position).
    const holder = holderOf(snapshot.camera.follow ?? -1);

    if (holder === undefined) {
      flareView.eye = undefined;
    } else {
      holder.updateMatrixWorld(true);
      controlEye.setFromMatrixPosition(
        (holder.getObjectByName('Eye') ?? holder).matrixWorld
      );
      flareView.eye = controlEye;
    }

    flareView.drawingWidth = Math.round(
      viewport.deviceWidth *
        Math.min(1, presentation.maxRenderDpr / viewport.dpr)
    );

    return flareView;
  };

  /** The underwater camera filter stage: the pipeline is touched only when the eye enters or leaves the water. */
  const underwaterFilter = createUnderwaterSync(pipeline);
  /** Called every frame after the water has placed the eye. */
  const syncUnderwaterFilter = () => {
    underwaterFilter.sync(environment.eyeFilter());
  };

  /** The sky's wind velocity this frame, Torque axes (one array for the match). */
  const skyWind: [number, number, number] = [0, 0, 0];
  /** The map world's view cells (`WORLD_*`), refilled each frame. */
  const worldView = new Float64Array(WORLD_VIEW_CELLS);
  /**
   * Draws the latest snapshot: place the objects, frame the camera, scale the labels, render. `present` false stops before
   * the render (a read-back's capture renders into its own target).
   */
  const draw = (snapshot: RenderSnapshot, present = true) => {
    place(snapshot);
    effects?.render();
    // `$pref::TrajectoryMode` 1 hides the aid (`script:base/client/default.bind.cs:353-356`).
    aid?.update(aidVisible(controls.view().trajectoryMode));
    frameCamera(snapshot);
    worldView[WORLD_CANVAS_HEIGHT] = renderer.domElement.height;
    worldView[WORLD_DETAIL_HEIGHT] =
      viewport.deviceWidth > 0
        ? (DETAIL_VIEWPORT_WIDTH * viewport.deviceHeight) / viewport.deviceWidth
        : 600;
    world.update(camera, clock, worldView);
    sceneObjects.update(clock.seconds, sceneView(snapshot));
    // The drops advance by the frame's time around this frame's eye, in the sky's wind (T-196).
    const { windDirection, windSpeed } = snapshot.hud;
    const blowing = windSpeed > 0 ? windSpeed : 0;
    skyWind[0] = windDirection[0] * blowing;
    skyWind[1] = windDirection[1] * blowing;
    skyWind[2] = windDirection[2] * blowing;
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < precipitation.length; index += 1) {
      precipitation[index]?.update(
        renderer,
        clock.seconds,
        camera,
        skyWind,
        appliedHorizontal
      );
    }
    // The strikes the sim tick has reached, drawn at their age (T-203).
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < lightnings.length; index += 1) {
      lightnings[index]?.update(clock.seconds, snapshot.tick, camera);
    }
    if (worldEmitters !== undefined) {
      // `ParticleEngine::windVelocity` as the cannon's particles take it (`singlecannon-effects.ts` `onTick`).
      emitterWind[0] = windDirection[0] * windSpeed;
      emitterWind[1] = windDirection[1] * windSpeed;
      emitterWind[2] = windDirection[2] * windSpeed;
      worldEmitters.render(emitterFrame);
      pipeline.setAdditiveActive(
        cannonAdditive || worldEmitters.additiveAlive()
      );
    }
    syncUnderwaterFilter();
    labels.update(camera, viewport.deviceHeight);
    plates.update(camera, viewport.deviceWidth, viewport.deviceHeight);
    toneGrade?.sync(activePreset.id === 'modern');
    projectedShadows.update(camera, clock.seconds * 1000);

    if (!present) {
      return;
    }

    // The GUI goes over the encoded frame, as the original draws its GUI after the 3D view (T-115): each overlay renders
    // its own target first, and the pipeline's output stage composites them (T-374).
    renderer.getDrawingBufferSize(overlaySize);
    plates.render(renderer, plateLayer, overlaySize.x, overlaySize.y);
    drawWindArrow(snapshot);
    drawRadar(snapshot);
    pipeline.render();
  };

  /** Stops the match with the failure: the HUD shows it and nothing advances. */
  const stop = (error: Error) => {
    failure = error;

    // A stopped match (a desync, a sim error) cannot be rejoined: the device no longer has an active match.
    // spec: docs/specs/release/versions.md#carrying-the-versions
    if (recordActive) {
      clearActiveMatch(localStorage);
      recordActive = false;
    }
    log.error('simulation stopped', { message: error.message });
    bus.dispatch({
      message: error.message,
      status: 'error',
      type: 'renderer/failed'
    });
  };

  /** Feeds wall-clock time to the driver and keeps the snapshot it returns. */
  const advance = () => {
    if (driver === undefined || failure !== undefined) {
      return;
    }

    const result = driver.advanceBlock(timeBlock);

    if (result instanceof Error) {
      stop(result);

      return;
    }

    latest = result;
  };

  const timestamps: { frame: number; value: number }[] = [];
  let frameNumber = 0;
  let resolving = false;
  let overlaps = 0;
  let pendingFrames = false;
  // The WebGPU backend owns the device; its queue supplies a conservative fallback when timestamps are absent.
  const device = Reflect.get(renderer.backend, 'device') as
    | undefined
    | {
        features: { has: (name: string) => boolean };
        queue: { onSubmittedWorkDone: () => Promise<void> };
      };
  /**
   * Starts a node frame as the renderer's animation loop does (three r186 `Animation.js`: `nodeFrame.update()`), so a
   * read-back rendered outside the loop is a frame of its own. `nodeFrame` is the renderer's private `_nodes.nodeFrame`.
   */
  const startNodeFrame = () => {
    const nodes = Reflect.get(renderer, '_nodes') as
      undefined | { nodeFrame?: { update: () => void } };

    if (nodes?.nodeFrame === undefined) {
      throw new Error(
        'three renderer has no node frame (Renderer._nodes.nodeFrame)'
      );
    }

    nodes.nodeFrame.update();
  };
  const timestampSupported =
    debugPerformance && device?.features.has('timestamp-query') === true;

  /** Records one GPU result; overlapping query resolves cannot be assigned to individual frames. */
  const recordGpu = async (frameId: number, start: number) => {
    resolving = true;
    const combined = pendingFrames;
    pendingFrames = false;
    try {
      if (device === undefined) return;
      const value = timestampSupported
        ? await renderer.resolveTimestampsAsync('render')
        : (await device.queue.onSubmittedWorkDone(), performance.now() - start);
      if (value !== undefined && !combined && frameNumber === frameId) {
        timestamps.push({ frame: frameId, value });
        if (timestamps.length > 2000) timestamps.shift();
      }
    } finally {
      resolving = false;
    }
  };

  /** The seconds the frame's entity step advances by, read by `stepEntity` (a callback made once, not per frame). */
  const step = { seconds: 0 };
  /** Advances one entity's animator and mixer by `stepSeconds`. */
  const stepEntity = ({
    animator,
    itemSampler,
    itemTime,
    mixer
  }: EntityObject) => {
    animator?.update(step.seconds);
    mixer?.update(step.seconds);
    if (itemSampler !== undefined && itemTime !== undefined) {
      itemTime[0] = (itemTime[0] ?? 0) + step.seconds;
      itemSampler.apply(itemTime);
    }
  };

  /** One frame of the engine's loop: real time into the fixed loop unless paused or manual, then draw. */
  const frame = (info: FrameInfo) => {
    // The loop's delta, clamped as before: a longer gap is a stall, not play time. The loop runs from the engine's
    // start, so the match's first frame gets one frame's delta (it was 0 when the match scheduled its own loop);
    // after a stop the loop re-seeds its clock, so a pause is never handed over as one delta.
    // Read from the loop's cells: the record's `deltaS` and `elapsedS` would box a double per read on this path.
    const delta = Math.min(
      (info.time[FRAME_DELTA_S] ?? 0) * 1000,
      MAX_FRAME_MS
    );
    const milliseconds = (info.time[FRAME_ELAPSED_S] ?? 0) * 1000;

    // The chase camera eases in and out of first person at `cameraSpeed` per second (`mCameraPos`).
    rig.advance(delta / 1000, controls.view().firstPerson);
    // `stats()` builds an object: only the manual clock reads the fed time (`animationSeconds`).
    clock.seconds = animationSeconds(
      manualClock ? (driver?.stats().fedMs ?? 0) : 0,
      manualClock,
      milliseconds
    );

    if (debugPerformance) performance.mark('botzin:sim:start');
    if (!manualClock && !paused) {
      // A rollback match runs on its own timer (`pump`), not on the draw rate.
      if (room.kind === 'local') {
        timeBlock.deltaMs = delta;
        advance();
      }

      step.seconds = delta / 1000;
      entities.forEach(stepEntity);

      effects?.advance(delta, latest);
      worldEmitters?.advance(delta);
      decals.advance(delta);
    }

    if (debugPerformance) {
      performance.mark('botzin:sim:end');
      performance.measure('botzin:sim', 'botzin:sim:start', 'botzin:sim:end');
      performance.clearMarks('botzin:sim:start');
      performance.clearMarks('botzin:sim:end');
    }
    if (latest !== undefined) {
      // The match is over: the device no longer has an active match to reopen (versions.md, "Carrying the versions").
      if (recordActive && latest.hud.phase === 'over') {
        clearActiveMatch(localStorage);
        recordActive = false;
      }

      alphas[alphaCount % ALPHA_TRAIL] = latest.alpha;
      alphaCount += 1;

      const submitStart = debugPerformance ? performance.now() : 0;
      if (debugPerformance) performance.mark('botzin:render:start');
      draw(latest);
      if (debugPerformance) {
        performance.mark('botzin:render:end');
        performance.measure(
          'botzin:render',
          'botzin:render:start',
          'botzin:render:end'
        );
        performance.clearMarks('botzin:render:start');
        performance.clearMarks('botzin:render:end');
        frameNumber += 1;
        // The Inspector resolves the GPU timestamps itself; a second resolver would take its results.
        if (inspector !== undefined) {
          // Counted, not resolved.
        } else if (resolving) {
          overlaps += 1;
          pendingFrames = true;
        } else void recordGpu(frameNumber, submitStart);
      }
    }
  };

  let lastNetStats: ReturnType<NetSession['stats']> | undefined;
  let lastNetStatsAt = 0;

  /** The simulation values the dev inspector shows. Reads only: a copy of counters, never a write (INV-DATA-001). */
  const readSim = () => {
    const nowMs = performance.now();

    // The module's counters are read at most four times a second, like the network panel.
    if (netSession !== undefined && nowMs - lastNetStatsAt >= NET_HUD_MS) {
      lastNetStatsAt = nowMs;
      lastNetStats = netSession.stats();
    }

    const stats = netSession === undefined ? undefined : lastNetStats;

    return {
      confirmedTick: stats?.confirmedTick ?? latest?.confirmedTick ?? 0,
      inputDelay: stats?.delay ?? 0,
      maxInputDelay: stats?.maxDelay ?? 0,
      maxRollbackDepth: stats?.maxDepth ?? 0,
      netStatus,
      rollbackDepth:
        stats === undefined ? 0 : Math.max(0, stats.tick - stats.confirmedTick),
      rollbacks: stats?.rollbacks ?? 0,
      rttConfiguredMs: lagMs * 2,
      // T-165: the fixed binary frame the shell reads each tick (`packages/sim/src/frame.rs`), read in place.
      snapshotBytes: (session ?? netSession)?.frameBytes() ?? 0,
      snapshotEntities: latest?.entities.length ?? 0,
      snapshotEvents: latest?.events.length ?? 0,
      tick: latest?.tick ?? 0,
      ticksRun: driver?.stats().ticksRun ?? 0
    };
  };

  // The bus bindings, the key listeners and the gestures exist only while the scene is active: `activate` attaches
  // them, `dispose` detaches them.
  /** Detaches the bus bindings (reset, labels, pause). */
  let detach: () => void = () => undefined;
  /** Stops following the viewport. */
  let stopResize: () => void = () => undefined;
  /** Removes the key and pointer listeners. */
  let detachControls: () => void = () => undefined;
  /** Stops routing the chat's gesture commands. */
  let detachGestures: () => void = () => undefined;

  /** The opponent is reachable: start the rollback session as the client the two transport ids decide. */
  const joined = ({
    clientId,
    peer
  }: {
    readonly clientId: number;
    readonly peer: string;
  }) => {
    // A peer that leaves and comes back does not restart the match.
    if (netSession !== undefined) {
      return;
    }

    const created = sim.createNetSession(
      {
        content: contentText,
        setup: JSON.stringify(setup),
        shapes: shapeBlob,
        terrain: terrainFile
      },
      clientId
    );

    if (created instanceof Error) {
      stop(created);

      return;
    }

    netSession = created;
    session = undefined;
    // spec: docs/specs/release/versions.md#carrying-the-versions
    // The device remembers the match, so a new tab or a reload opens the client it requires (versions.md, "Carrying
    // the versions"): the room id and the versions, never the secret (INV-NET-003). The match runs only in a
    // development build, whose sim is `dev`.
    if (room.kind !== 'local') {
      writeActiveMatch(localStorage, room.roomId, {
        assets: BUILD_RELEASE.assets,
        client: BUILD_RELEASE.client,
        sim: DEV
      });
      recordActive = true;
    }
    opponent = peer;
    localClient = clientId;
    netDriver = createNetDriver({
      inputs: createInputSource({
        clientIds: [clientId],
        controls,
        look: routeLook,
        script: script
          ? createFireScript({
              aim,
              client: clientId,
              holdTicks: 10,
              idleTurns: idle,
              shots,
              /** T-153: the aim reads the trajectory aid's path of the bot it charges. */
              trajectory: (buffer) => netSession?.trajectory(buffer) ?? 0
            })
          : undefined
      }),
      keys,
      /** The monotonic clock the delay controller reads. */
      now: () => performance.now(),
      onTick,
      /** Moves one message to the opponent. */
      send: (bytes) => {
        netLink?.send(bytes);
      },
      session: created
    });
    // The net driver takes the milliseconds as a number (a rollback match runs on its own timer, not on the draw rate).
    const net = netDriver;

    driver = {
      /** Feeds the frame's milliseconds to the rollback driver, which takes them as a number. */
      advanceBlock: (block) => net.advance(block.deltaMs),
      latest: net.latest,
      stats: net.stats
    };

    const first = netDriver.latest();

    if (first instanceof Error) {
      stop(first);

      return;
    }

    latest = first;
    lastPump = undefined;
    netStatus = 'playing';
    publishNet();
    log.debug('opponent joined', { client: clientId });
  };

  /** The opponent's frames go straight to the module; a rollback they cause shows in the next draw. */
  const received = (bytes: Uint8Array) => {
    if (netDriver === undefined || failure !== undefined) {
      return;
    }

    const dropped = netDriver.receive(bytes);

    if (dropped !== undefined) {
      log.warn('peer message dropped', { message: dropped.message });
    }

    const current = netDriver.latest();

    if (current instanceof Error) {
      stop(current);

      return;
    }

    latest = current;
  };

  /** The opponent left: its missing inputs are neutral from now on. */
  const left = () => {
    opponent = undefined;

    if (netSession === undefined || netStatus !== 'playing') {
      return;
    }

    const failed = netSession.peerLeft();

    if (failed !== undefined) {
      stop(failed);

      return;
    }

    netStatus = 'left';
    publishNet();
    clearActiveMatch(localStorage);
    recordActive = false;
  };

  let lastPump: number | undefined;
  let lastNetPublish = 0;
  let pumpTimer: ReturnType<typeof setInterval> | undefined;

  /** The rollback match's loop: real time into the fixed loop, messages out, counters to the panel. */
  const pumpWork = () => {
    const nowMs = performance.now();
    const delta =
      lastPump === undefined ? 0 : Math.min(nowMs - lastPump, MAX_FRAME_MS);

    lastPump = nowMs;

    if (netDriver === undefined || manualClock || paused) {
      return;
    }

    timeBlock.deltaMs = delta;
    advance();

    if (nowMs - lastNetPublish >= NET_HUD_MS) {
      lastNetPublish = nowMs;
      publishNet();
    }
  };

  /** Measures the separate rollback pump only for debug sessions. */
  const pump = () => {
    if (debugPerformance) performance.mark('botzin:sim:pump:start');
    pumpWork();
    if (debugPerformance) {
      performance.mark('botzin:sim:pump:end');
      performance.measure(
        'botzin:sim',
        'botzin:sim:pump:start',
        'botzin:sim:pump:end'
      );
      performance.clearMarks('botzin:sim:pump:start');
      performance.clearMarks('botzin:sim:pump:end');
    }
  };

  if (room.kind !== 'local' && transportPlan !== undefined) {
    if (room.kind === 'host') {
      // The credentials go in the address bar's fragment, which the browser never sends anywhere (INV-NET-003).
      page.shareRoom(room);
    }

    netLink = createNetLink({
      lagMs,
      /** Publishes an unsuccessful connection attempt while still waiting for an opponent. */
      onFailure: () => {
        if (netStatus === 'waiting') {
          netStatus = 'failed';
          publishNet();
        }
      },
      onJoin: joined,
      onLeave: left,
      onMessage: received,
      onReliable: hudFeeds.receive,
      transport: transportPlan.connect({
        io: gateIoOf(page),
        roomId: room.roomId,
        secret: room.secret
      })
    });
    pumpTimer = setInterval(pump, PUMP_MS);
    publishNet();
  }

  /** Releases the bus bindings, the key listeners and everything the match created; the renderer is the engine's. */
  const dispose = () => {
    clearInterval(pumpTimer);
    hudFeeds.dispose();
    void netLink?.dispose();
    netSession?.free();
    netSession = undefined;
    detachControls();
    detachGestures();
    stopResize();
    detach();
    stopMatch();

    if (
      itemShape !== undefined &&
      itemShape !== null &&
      !(itemShape instanceof Promise)
    ) {
      itemShape.dispose();
    }

    guiFont.dispose();
    windArrow?.dispose();
    radar?.dispose();
    sound.dispose();
    inspector?.dispose();
    toneGradeClosed = true;
    toneGrade?.dispose();
    toneGrade = undefined;
    stack.dispose();
    sceneObjects.dispose();
    for (const drops of precipitation) drops.dispose();
    for (const strikes of lightnings) strikes.dispose();
    effects?.dispose();
    worldEmitters?.dispose();
    decals.dispose();
    aid?.dispose();
    // Engine-life resources no module disposes itself (T-220): the shadow targets and atlas, the loaded shape templates, the
    // terrain and the statics, and the projectile ball.
    projectedShadows.dispose();
    botModel.dispose();

    for (const model of weaponModels.values()) {
      if (model !== null && !(model instanceof Promise)) {
        model.dispose();
      }
    }

    worldDisposer.dispose();
    replicas.dispose();

    projectileGeometry.dispose();
    projectileMaterial.dispose();
    // The renderer is the engine's and outlives this match: its `info` gets its own methods back.
    uniformTracker?.dispose();
  };

  inspector?.populate({
    applyViewport,
    background: environment.background,
    camera,
    /** Whether `?camera=` froze the camera. */
    cameraFrozen: () => devCamera !== null,
    cameraOffset: CAMERA_OFFSET,
    /** The match clock in seconds. */
    clockSeconds: () => clock.seconds,
    environment: environment.tuning,
    fog: fogModel,
    layers: [
      { name: 'terrain', object: terrain.mesh },
      { name: 'statics', object: statics.group },
      { name: 'interiors', object: interiors.group },
      { name: 'sceneObjects', object: sceneObjects.group },
      ...(foliage === undefined
        ? []
        : [{ name: 'foliage', object: foliage.mesh }])
    ],
    lighting,
    pipeline,
    presentation,
    shadows: projectedShadows,
    sim: readSim,
    sun: mapEnvironment.sun,
    /** The viewport the tracker measured. */
    viewport: () => viewport
  });
  applyViewport();
  // Warm-up before the loop and the ready signal (T-138): the first draws create every pipeline the match uses (scene
  // pass target, materials, output stage) and the awaited queue drain keeps their GPU work from landing in the first
  // seconds of play, where a frame over MAX_FRAME_MS would drop fed time. Nothing here changes the match state.
  if (latest !== undefined && !manualClock) {
    // The weapon shape loads when a bot first mounts it, which is the turn's start, seconds in. Loading the match's
    // weapon here, and drawing one clone, puts its materials in the warm-up frames (T-158).
    weaponModelFor(EFFECT_WEAPON);

    const weaponLoad = weaponModels.get(EFFECT_WEAPON);

    if (weaponLoad instanceof Promise) {
      await weaponLoad;
    }

    draw(latest);
    draw(latest);
    // The projectile, explosion, debris and particle materials are not in a frame until the first shot (T-158).
    const loadedWeapon = weaponModels.get(EFFECT_WEAPON);
    const warmWeapon =
      loadedWeapon instanceof Promise || loadedWeapon === undefined
        ? undefined
        : loadedWeapon?.create();
    // The plain ball a projectile of another weapon is drawn as.
    const warmBall = new Mesh(projectileGeometry, projectileMaterial);

    warmBall.frustumCulled = false;

    /** One frame with every object the warm-up reveals in view. */
    const drawWarm = () => {
      statics.warm(() => {
        sceneObjects.warm(() => {
          scene.add(warmBall);
          if (warmWeapon !== undefined) {
            warmWeapon.root.traverse((node) => {
              node.frustumCulled = false;
            });
            scene.add(warmWeapon.root);
          }

          renderer.getDrawingBufferSize(overlaySize);
          plates.render(renderer, plateLayer, overlaySize.x, overlaySize.y);
          plates.warm(renderer, plateLayer, overlaySize.x, overlaySize.y);
          windArrow?.render(
            renderer,
            windLayer,
            camera.matrixWorld.elements,
            [0, 1, 0],
            viewport
          );
          radar?.render(
            renderer,
            radarLayer,
            camera.matrixWorld.elements,
            [],
            null,
            viewport
          );
          pipeline.render();
          warmWeapon?.root.removeFromParent();
          warmBall.removeFromParent();
        });
      });
    };

    /** The cannon's layers and the world emitters' are all in the warm-up frame. */
    const drawAll = () => {
      if (worldEmitters === undefined) {
        drawWarm();
      } else {
        worldEmitters.warm(drawWarm);
      }
    };

    if (effects === undefined) {
      drawAll();
    } else {
      effects.warm(drawAll);
    }
    await gpuIdle(renderer);
  }

  /**
   * The scene becomes the one the loop draws: attach the bus bindings, the viewport subscription, the key listeners and
   * the gestures, then publish the first UI state. Nothing of the match listens or draws before this.
   */
  // spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
  const activate = () => {
    detach = bindRenderer(bus, {
      /** Restarts the match from tick 0. */
      reset: () => {
        // A match over the network has no restart: the other peer would not follow.
        if (room.kind !== 'local') {
          return;
        }

        stopMatch();
        planted?.(scene);

        const restarted = startMatch();

        if (restarted !== undefined) {
          failure = restarted;
        }
      },
      /** Shows or hides the debug labels and the nameplates together (the HUD's label toggle). */
      setLabelsVisible: (visible) => {
        labels.setVisible(visible);
        plates.setVisible(visible);
      },
      /** Freezes or resumes the simulation clock. */
      setPaused: (next) => {
        paused = next;
      }
    });
    stopResize = bus.subscribe(() => {
      if (bus.getState().viewport !== viewport) {
        applyViewport();
      }
    });
    detachControls = controls.attach(window, canvas);
    // `/1`..`/10` in the chat plays gesture N through the sim's `playGr` command (T-181).
    detachGestures = chat.onGesture(controls.gesture);
    // The viewport may have changed between the warm-up and now.
    applyViewport();
    bus.dispatch({
      backend: 'webgpu',
      sceneTerrain: true,
      type: 'renderer/ready'
    });
  };

  log.debug('match ready', {
    hasIdle: botModel.hasIdle,
    meshes: botModel.meshCount(),
    tickMs: session?.tickMs
  });

  /**
   * Renders the pipeline offscreen at the current camera and reads the pixels back (screenshots of WebGPU are
   * unreliable). The target is 8-bit and not `SRGBColorSpace`: the pipeline's `output` stage already encodes in the
   * shader, so an sRGB target would encode a second time (ADR 0015, review). It is device-sized, while the scene pass
   * follows the canvas, so above the 1.75 render DPR cap the pass is stretched to it.
   */
  const readFrame = () => {
    // The nameplates at the read-back's size, then the frame with only their layer (`CAPTURE_LAYERS`).
    plates.render(
      renderer,
      plateLayer,
      viewport.deviceWidth,
      viewport.deviceHeight
    );

    return stack.readFrame(
      viewport.deviceWidth,
      viewport.deviceHeight,
      CAPTURE_LAYERS
    );
  };

  /**
   * For each bot: where its object is in the scene next to the snapshot's position, how far it floats above the
   * ground (the terrain mesh or a static's collision hull), where it lands on the screen, and how many pixels change in a window around it when the bots are
   * hidden (proof that the converted model is drawn there).
   */
  const inspect = async () => {
    if (latest === undefined) {
      return [];
    }

    const snapshot = latest;

    draw(snapshot);

    const withBots = await readFrame();

    botsVisible = false;
    draw(snapshot);

    const withoutBots = await readFrame();

    botsVisible = true;
    draw(snapshot);
    camera.updateMatrixWorld();

    return snapshot.entities
      .filter((entity) => entity.kind === 'bot')
      .map((entity) => {
        const holder = holderOf(entity.id);
        const pose = blendPose(entity.prev, entity.curr, snapshot.alpha);
        const expected = toScene(pose.position);
        const position = holder?.position ?? new Vector3(Number.NaN);
        const ray = new Raycaster(
          new Vector3(position.x, position.y + 50, position.z),
          new Vector3(0, -1, 0)
        );
        // The ground is what the simulation collides with: the terrain and the statics' collision hulls (the
        // `role: 'collision'` nodes of the converted shapes). The highest surface at or below the bot is its ground.
        const hulls: Object3D[] = [];

        statics.group.traverse((node) => {
          if (node.userData.role === 'collision') {
            hulls.push(node);
          }
        });
        const hits = ray
          .intersectObjects([terrain.mesh, ...hulls], true)
          .filter((hit) => hit.point.y <= position.y + 0.01)
          .sort((a, b) => b.point.y - a.point.y);
        const ground = hits[0];
        const ndc = position
          .clone()
          .add(new Vector3(0, 0.75, 0))
          .project(camera);
        const centreX = ((ndc.x + 1) / 2) * viewport.deviceWidth;
        const centreY = ((1 - ndc.y) / 2) * viewport.deviceHeight;

        return {
          changed: changedPixels(withBots, withoutBots, viewport.deviceWidth, {
            centreX,
            centreY,
            half: INSPECT_HALF
          }),
          clientTeam: entity.team,
          groundGap: ground === undefined ? null : position.y - ground.point.y,
          groundHits: hits.map((hit) => hit.point.y),
          id: entity.id,
          model: holder?.children.length ?? 0,
          onScreen: Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && ndc.z < 1,
          scene: [position.x, position.y, position.z],
          snapshot: [...expected],
          snapshotSim: pose.position
        };
      });
  };

  return {
    backend: 'webgpu',
    /** Test seam behind `?debug`: drive and inspect the match. */
    match: {
      ...(DEBUG_BUILD
        ? {
            /**
             * Loads a `.cube` colour-grading LUT from a URL as the `grade` lever group's `custom` table and selects it
             * (`features/tone-grade.ts`). Returns the failure message, or undefined. The grade shows while
             * `grade.enabled` is on and the preset is Modern.
             */
            loadLut: async (url: string) =>
              toneGrade === undefined
                ? 'tone and grade levers not loaded yet'
                : (await toneGrade.loadCube(url))?.message,
            /**
             * Dev placement of a footprint decal (T-219, `debug/decal-commands.ts`): the print of `decal` under the world point,
             * through the live step's ray and decal path, `ageMs` into its life. Returns the refusal message, or undefined.
             */
            placeFootprint: (
              decal: keyof typeof DECAL_BLOCKS,
              position: readonly [number, number, number],
              yaw: number,
              ageMs: number
            ) =>
              footprints.place(decal, position, yaw, ageMs)
                ? undefined
                : 'no print: the ray from above the point found no terrain',
            /** Returns Classic and refuses unavailable variants. */
            preset: (id?: string) => {
              if (id !== undefined && id !== activePreset.id) {
                const next =
                  id === 'classic' || id === 'modern'
                    ? resolve({ base: id }, {})
                    : new Error(`unknown preset ${id}`);
                const failure =
                  next instanceof Error
                    ? next
                    : pipeline.setFeatures(next.features);
                if (failure === undefined && !(next instanceof Error))
                  activePreset = next;
                else console.warn('preset ignored', { requested: id });
              }
              return activePreset.id;
            },
            /**
             * Queues a debug command for the local sim (T-183, `debug/sim-commands.ts`, `docs/architecture/levers.md`):
             * JSON of the schema's `DebugCommand`. Returns the refusal message, or undefined when it was queued; a
             * match against a peer refuses it.
             */
            simDebug: (command: string) =>
              session === undefined
                ? 'no local match: debug commands run only in a local match'
                : session.debug(command)?.message
          }
        : {}),
      ...(import.meta.env.DEV
        ? {
            /**
             * The kit check (T-368): the latest snapshot drawn at a fixed water clock with only the map world shown (sky,
             * water, terrain, statics, interiors and the lights), read back, against the same frame from a scene built from the
             * render kit alone (`debug/kit-frame.ts`). Compared here, channel by channel: `within` counts the pixels whose
             * largest channel difference is at most `bound`, `varied` the match pixels unlike its first one (a blank frame
             * would pass otherwise).
             */
            kitFrames: async (seconds: number, bound = 13) => {
              if (latest === undefined) {
                return { error: 'no snapshot yet' };
              }

              startNodeFrame();
              clock.seconds = seconds;
              draw(latest, false);

              const shown = new Set<Object3D>([
                ...lighting.objects,
                interiors.group,
                statics.group,
                terrain.mesh,
                ...environment.objects
              ]);
              const hidden = scene.children.filter(
                (child) => child.visible && !shown.has(child)
              );
              const width = viewport.deviceWidth;
              const height = viewport.deviceHeight;

              for (const child of hidden) child.visible = false;
              const matchPixels = await stack.readFrame(width, height);
              for (const child of hidden) child.visible = true;

              const { readKitFrame } = await import('../debug/kit-frame.ts');
              const kitPixels = await readKitFrame({
                camera,
                clock: { seconds },
                environment: {
                  ...(devFogStart === undefined
                    ? {}
                    : { fogStart: devFogStart }),
                  sky: mapEnvironment.sky,
                  sun: mapEnvironment.sun
                },
                height,
                preset,
                renderer,
                view: worldView,
                width,
                world: worldInputs
              });

              if (kitPixels instanceof Error) {
                return { error: kitPixels.message };
              }

              let equal = 0;
              let within = 0;
              let varied = 0;
              let largest = 0;

              for (let at = 0; at < matchPixels.length; at += 4) {
                let difference = 0;

                for (let channel = 0; channel < 3; channel += 1) {
                  difference = Math.max(
                    difference,
                    Math.abs(
                      (matchPixels[at + channel] ?? 0) -
                        (kitPixels[at + channel] ?? 0)
                    )
                  );
                }

                if (difference === 0) equal += 1;
                if (difference <= bound) within += 1;
                largest = Math.max(largest, difference);
                if (
                  matchPixels[at] !== matchPixels[0] ||
                  matchPixels[at + 1] !== matchPixels[1] ||
                  matchPixels[at + 2] !== matchPixels[2]
                )
                  varied += 1;
              }

              return {
                equal,
                height,
                hidden: hidden.length,
                largest,
                pixels: width * height,
                varied,
                width,
                within
              };
            },
            /**
             * The field-item limit of the running match, read-only: `fieldItems.maxItems` of the loaded content, which is
             * `$Game::MaxItems` (`script:base/server/game.cs:6`). The restart check (`e2e/mvp.ts` `settle`) waits for this
             * many items instead of a copy of it (T-252).
             */
            maxItems: fieldItemLimit(content),
            /** Overrides a plate label for captures without changing the simulation. */
            plateName: (id: number, text: null | string) => {
              plateNameOverride = text === null ? null : { id, text };
            }
          }
        : {}),
      /** Feeds `milliseconds` of wall-clock time to the fixed loop, as that much real time would. */
      advance: (milliseconds: number) => {
        // In slices the loop accepts, as that many frames would: one frame never runs more than a few ticks.
        for (let left = milliseconds; left > 0; left -= MAX_FRAME_MS) {
          timeBlock.deltaMs = Math.min(left, MAX_FRAME_MS);
          advance();
          // The effects age with the same slices, as a frame would age them (T-150).
          effects?.advance(Math.min(left, MAX_FRAME_MS), latest);
          worldEmitters?.advance(Math.min(left, MAX_FRAME_MS));
          decals.advance(Math.min(left, MAX_FRAME_MS));
        }

        // No draw here: the animation loop draws the latest snapshot on the next frame (a test that steps thousands of
        // ticks would otherwise queue thousands of renders on the GPU).
        return {
          failure: failure?.message ?? null,
          ticks: driver?.stats().ticksRun ?? 0
        };
      },
      /**
       * Places and freezes the camera at `x,y,z;tx,ty,tz;fov` in Torque world coordinates (T-096), or releases it with
       * `null`. Returns the refusal message, or `null` when it took.
       */
      camera: (value: null | string) => setDevCamera(value)?.message ?? null,
      /** The camera as drawn: scene and Torque position and aim, the vertical FOV, aspect and the frozen flag. */
      cameraState: () => {
        camera.updateMatrixWorld();
        const forward = camera.getWorldDirection(new Vector3());

        return {
          aspect: camera.aspect,
          forwardTorque: sceneToTorque([forward.x, forward.y, forward.z]),
          frozen: devCamera !== null,
          horizontalFovDegrees:
            (2 *
              Math.atan(
                Math.tan((camera.fov * Math.PI) / 360) * camera.aspect
              ) *
              180) /
            Math.PI,
          marker: DEV_CAMERA_MARKER,
          /** The camera director's mode of the latest snapshot (T-178). */
          mode: modeReadout.mode(),
          /** The turn phase of the snapshot `mode` was computed from (the drawn one; `match.snapshot()` is a tick ahead). */
          modePhase: modeReadout.phase(),
          modeTurnClient: modeReadout.turnClient(),
          positionScene: camera.position.toArray(),
          positionTorque: sceneToTorque([
            camera.position.x,
            camera.position.y,
            camera.position.z
          ]),
          /** The camera rig (T-151): the third-person fraction, the head and the orbit angles. */
          rig: {
            eyeElevation: rig.eyeElevation(1),
            headYaw: rig.headYaw(1),
            orbit: { ...rig.orbit },
            pos: rig.pos()
          },
          verticalFovDegrees: camera.fov
        };
      },
      /**
       * The latest snapshot drawn at a fixed water clock and read back (T-091 look check): the same state gives the
       * same pixels, so two captures compare. Returns the frame size and its RGBA bytes.
       */
      capture: async (seconds: number) => {
        if (latest === undefined) {
          return undefined;
        }

        // Every per-frame update `draw` makes, at this clock, then the read-back's own render, as a node frame of its own:
        // three re-skins a skinned mesh once per `frameId` (`Skinning.js`), which only its animation loop advances
        // (`Animation.js`), so a capture rendered within the last frame's id reused that frame's bone matrices, a function
        // of frame timing (T-274).
        startNodeFrame();
        clock.seconds = seconds;
        draw(latest, false);

        return {
          height: viewport.deviceHeight,
          pixels: await readFrame(),
          width: viewport.deviceWidth
        };
      },
      /**
       * Per bot: the clips its threads are on after the latest snapshot (T-065): the body's root and arm sequences, the
       * mounted weapon and the image thread's sequence and clip.
       */
      clips: () => {
        if (latest !== undefined) {
          place(latest);
        }

        return [...entities]
          .filter(([, object]) => object.animator !== undefined)
          .map(([id, object]) => ({ id, ...object.animator?.active() }));
      },
      /** SingleCannon's effects as drawn now: visible meshes of each kind and the live pools (T-150); `null` without them. */
      effects: () => effects?.describe() ?? null,
      /** Points the camera at one entity until cleared with `null`. */
      focus: (id: null | number) => {
        focus = id;
      },
      /** The placed foliage billboards (T-097): `[x, y, z, width, height, flipped]` in Torque axes. */
      foliage: () =>
        (foliage?.items ?? []).map((item) => [
          item.x,
          item.y,
          item.z,
          item.width,
          item.height,
          item.flipped
        ]),
      /** Recent frame alphas (real-time mode) and counters of the loop. */
      frames: () => ({ ...driver?.stats(), alphas: recentAlphas() }),
      inspect,
      /** The mission interiors as the scene built them: file and placement (T-264). */
      interiors: () => interiors.describe(),
      /** The map's lightning: the pool, the strikes started and the live ones (T-203). */
      lightning: () => lightnings.map((strikes) => strikes.describe()),
      /**
       * Every material in the loaded scene, with its owner, whether it is a node material, and the class of its colour
       * graph (T-084: a TSL node, never a fixed-function colour); `custom` marks graphs other than the default
       * `materialColor`, that is the terrain blend.
       */
      materialAudit: () => {
        const audit: {
          colorNode: null | string;
          custom: boolean;
          fogged: boolean;
          isNode: boolean;
          isTslNode: boolean;
          owner: string;
          type: string;
        }[] = [];

        scene.traverse((node) => {
          if (!('material' in node)) {
            return;
          }

          const material: unknown = node.material;

          for (const item of Array.isArray(material)
            ? (material as unknown[])
            : [material]) {
            const record = item as {
              colorNode?: { constructor: { name: string }; isNode?: boolean };
              fog?: boolean;
              isNodeMaterial?: boolean;
              type?: string;
            };
            const colorNode = record.colorNode;

            audit.push({
              colorNode: colorNode?.constructor.name ?? null,
              custom: colorNode !== undefined && colorNode !== materialColor,
              fogged: record.fog === true && scene.fogNode?.isNode === true,
              isNode: record.isNodeMaterial === true,
              isTslNode: colorNode?.isNode === true,
              owner: node.name || node.type,
              type: record.type ?? 'unknown'
            });
          }
        });

        return audit;
      },
      /** Reports actual scene materials and renderer counters for the performance oracle. */
      performance: () => {
        const nonNode: string[] = [];
        const withoutColorNode: string[] = [];
        let materials = 0;

        scene.traverse((node) => {
          if ('material' in node) {
            const material: unknown = node.material;
            for (const item of Array.isArray(material)
              ? (material as unknown[])
              : [material]) {
              materials += 1;
              if (
                typeof item === 'object' &&
                item !== null &&
                (!('isNodeMaterial' in item) || item.isNodeMaterial !== true)
              ) {
                nonNode.push(
                  `${node.name || node.type}: ${'type' in item ? String(item.type) : 'unknown'}`
                );
              }
              if (
                typeof item === 'object' &&
                item !== null &&
                (!('colorNode' in item) ||
                  item.colorNode === null ||
                  item.colorNode === undefined)
              ) {
                withoutColorNode.push(node.name || node.type);
              }
            }
          }
        });

        return {
          calls: renderer.info.render.drawCalls,
          frameNumber,
          gpuSource: timestampSupported
            ? 'timestamp-query'
            : 'queue upper bound',
          materials,
          nonNode,
          overlaps,
          statics: statics.group.children.length,
          textureBytes: renderer.info.memory.texturesSize,
          timestamps: [...timestamps],
          triangles: renderer.info.render.triangles,
          withoutColorNode
        };
      },
      /** Current debug render frame, without traversing the scene. */
      performanceFrame: () => frameNumber,
      /** Number of attributed GPU samples at or after `from`, without copying them. */
      performanceGpuCount: (from: number) => {
        let count = 0;
        for (const sample of timestamps) if (sample.frame >= from) count += 1;
        return count;
      },
      /** The render pipeline's stages, target, output settings, fog and lighting (T-091; ADR 0015, decision 7). */
      pipeline: () => pipeline.describe(),
      /**
       * Adds an identity stage in the `display` slot, turns it on and off again, and draws a frame each time (T-091):
       * proof that toggling a stage rebuilds the output node on the real renderer. Returns what `describe` said.
       */
      pipelineProbe: () => {
        const added = pipeline.addStage({
          /** The probe stage changes nothing: it hands back the colour it was given. */
          build: (previous) => previous,
          enabled: false,
          id: 'probe',
          slot: 'display'
        });
        const observed: boolean[] = [];

        for (const enabled of [true, false]) {
          const failure = pipeline.setStage('probe', enabled);

          pipeline.render();
          observed.push(
            failure === undefined &&
              pipeline
                .describe()
                .stages.some(
                  (stage) => stage.id === 'probe' && stage.enabled === enabled
                )
          );
        }

        return { added: added === undefined, observed };
      },
      /**
       * Holds one bot at `bot;x,y,z;yaw;sequence;rootPos;imagePos` in Torque coordinates, with its root and image
       * threads at fixed positions (T-028), or releases it with `null`. Returns the refusal message, or `null`.
       */
      pose: (value: null | string) => setDevPose(value)?.message ?? null,
      /**
       * The bot the pose holds (or the one given), as Torque would print it: entity id, its world matrix, the position
       * and heading, and the clips and positions of its threads; `null` when no such bot is drawn (T-028).
       */
      poseState: (id?: number) => {
        const target = id ?? devPose?.bot;
        const object = target === undefined ? undefined : entities.get(target);

        if (target === undefined || object === undefined) {
          return null;
        }

        const torque = sceneToTorque([
          object.holder.position.x,
          object.holder.position.y,
          object.holder.position.z
        ]);
        const yaw = object.holder.rotation.y;
        // Where the animated head sits above the bot's feet: negative when the pose turned the body upside down.
        object.holder.updateMatrixWorld(true);
        const head = object.holder.getObjectByName('Bip01_Head');

        return {
          ...object.animator?.active(),
          headAboveFeet:
            head === undefined
              ? null
              : head.getWorldPosition(new Vector3()).y -
                object.holder.position.y,
          held: devPose?.bot === target,
          id: target,
          marker: DEV_POSE_MARKER,
          matrixTorque: torqueMatrix(torque, yaw),
          nodesTorque: object.animator?.nodes() ?? null,
          positionTorque: torque,
          yaw
        };
      },
      /** The map's drawn precipitation: pool size, this frame's box and wind, steps taken (T-196). */
      precipitation: () => precipitation.map((drops) => drops.describe()),
      /** The dirigible movie actor and the `outdoorflash` shapes as the scene built them, and the movie's loop (T-110). */
      sceneObjects: () => ({
        durationMs: sceneObjects.durationMs,
        effects: sceneObjects.describeEffects(),
        failure: sceneObjects.failure()?.message ?? null,
        items: sceneObjects.describe()
      }),
      /** Holds the dirigible and the ambient clips at `seconds` since playback began; `null` releases them (T-110). */
      sceneTime: (seconds: null | number) => {
        sceneObjects.hold(seconds ?? undefined);
      },
      /**
       * Where a Torque point lands on the drawn frame, in normalised device coordinates (`x` right, `y` up, both -1 to 1),
       * and whether it is in front of the camera (T-156 placement check; the camera is the one of the last drawn frame).
       */
      screenOf: (x: number, y: number, z: number) => {
        camera.updateMatrixWorld();
        const point = new Vector3(x, z, -y).project(camera);

        return { front: point.z < 1, x: point.x, y: point.y };
      },
      /** Test seam (T-216): the projected shadows' atlas as RGBA bytes. */
      shadowAtlas: async () => Array.from(await projectedShadows.readAtlas()),
      /** Test seam (T-216): the projected shadows' dev levers, `strength` 1 is the original's. */
      shadowLevers: {
        /** Replaces the first slot's bitmap with 64 by 64 luminance bytes of the original's order. */
        setBitmap: (bytes: number[] | undefined) => {
          projectedShadows.setBitmap(
            bytes === undefined ? undefined : Uint8Array.from(bytes)
          );
        },
        setDetail: projectedShadows.setDetail,
        setEnabled: projectedShadows.setEnabled,
        setStrength: projectedShadows.setStrength
      },
      /**
       * The latest snapshot the renderer drew from, as a copy. The frame reader pools its entity records and rewrites
       * them each tick (`frame-reader.ts`, T-331), and a test that steps ticks keeps what it reads (`e2e/audio.ts` keeps
       * each bot's `curr.position`), so the handle hands out a detached copy. Dev and debug only; never on the frame path.
       */
      snapshot: () =>
        latest === undefined ? undefined : structuredClone(latest),
      /** The mission statics as the scene built them: shape, placement and the detail level drawn now (T-097). */
      statics: () => statics.describe(),
      /**
       * The dev path (T-203): starts a strike now at the Torque point `(x, y)`. A map without a `Lightning` gets one over
       * the stock constructor's values (`STOCK_LIGHTNING`) with `fields` laid on top (a mission's own values, for a look
       * check on a map that has none); it keeps no schedule of its own (`strikesPerMinute` 0).
       */
      strike: (x: number, y: number, fields?: Partial<LightningDesc>) => {
        const strikes =
          lightnings[0] ??
          makeLightning({ ...STOCK_LIGHTNING, strikesPerMinute: 0, ...fields });

        strikes?.strikeAt(x, y, clock.seconds);
      },
      /** The trajectory aid as drawn now (T-156): the dots shown, whether the mesh is visible; `null` without it. */
      trajectoryAid: () =>
        aid === undefined
          ? null
          : {
              dots: aid.count(),
              positions: aid.positions(),
              spot: aid.spotState(),
              visible: aid.mesh.visible
            },
      /** The wind arrow's last pose (T-157): the wind in the camera frame, and the arrow's columns; `null` without the shape. */
      windArrowPose: () => {
        const last = windArrow?.last();

        return last === undefined
          ? null
          : {
              direction: last.direction,
              x: [...last.axes.x],
              y: [...last.axes.y],
              z: [...last.axes.z]
            };
      }
    },
    /** Test seam behind `?debug` for a match over the network: the module's counters and confirmed hashes. */
    net: {
      /** Events the module reported (confirmed ticks only), oldest first. */
      events: () => [...netEvents],
      /** The state hash of every confirmed tick from `fromTick` on. */
      hashes: (fromTick = 0) => netSession?.hashes(fromTick) ?? [],
      /** What the page configured, so a test can see which transport ran and that no TURN server was used. */
      info: () => ({
        client: localClient,
        ...transportPlan?.info,
        opponent: opponent !== undefined,
        ...netLink?.stats()
      }),
      /** Stops the module from simulating beyond `tick` (0 lifts the limit). */
      limit: (tick: number) => {
        netSession?.limit(tick);
      },
      /** The module's counters, or undefined before the opponent joined. */
      stats: () => netSession?.stats(),
      /** `local`, `waiting`, `playing` or `left`. */
      status: () => netStatus
    },
    /**
     * Test seam behind `?debug` (T-117): the renderer's memory counters and the sizes of the pools this engine keeps,
     * read-only, for the memory check after a restart.
     */
    resources: () => ({
      ...renderer.info.memory,
      audio: sound.stats(),
      calls: renderer.info.render.drawCalls,
      decals: decals.stats(),
      effects: effects?.stats() ?? null,
      entities: entities.size,
      features: pipeline.ownedResources(),
      // The roots the lighting holds: a holder that left the match and stayed here is a leak (T-220).
      registered: lighting.describe().registered,
      // The uniform buffers by group name and size (T-220), so a step or growth in `uniformBuffers` names its owner.
      renderObjects: DEBUG_BUILD ? renderObjectCounts(renderer) : {},
      sceneChildren: scene.children.length,
      shadows: projectedShadows.stats(),
      shadowSlots: projectedShadows.activeCount(),
      uniformGroups: uniformTracker?.counts() ?? {},
      // The world's `ParticleEmitterNode`s (T-225): `null` on a map without any.
      worldEmitters: worldEmitters?.stats() ?? null
    }),
    /** What the scene manager drives: `frame` once per loop frame, after `activate`; `dispose` once. */
    scene: { activate, dispose, frame }
  };
};

/** A running match engine: the success value of {@link createMatchEngine}. */
export type MatchEngine = Exclude<
  Awaited<ReturnType<typeof createMatchEngine>>,
  Error
>;
