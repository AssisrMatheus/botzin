// The match's world: the render stack, the projected shadows, the map world, the bot model, the replicated shapes, the
// scenery, the precipitation, the mission wall, the scene objects and the foliage, built in the order the body built
// them and released, last created first, by one disposer (a failure part-way releases what was built). It also owns the
// Modern switch and the tone grade, and the world part of the frame: the map world's update, the scene objects, the
// drops, the underwater filter, the tone grade and the projected shadows. It decides no rule (INV-STRUCTURE-005).
import type { GraphicsPreset } from '@botzin/graphics-presets/preset';
import type { RenderSnapshot } from '@botzin/snapshot/types';
import type { Texture, WebGPURenderer } from 'three/webgpu';

import { modern, resolve } from '@botzin/graphics-presets/preset';
import { createLogger } from '@botzin/log/logger';
import { PerspectiveCamera, Scene } from 'three/webgpu';

import type { DevManifest } from '../../engine/assets/dev-assets.ts';
import type { GpuContentCache } from '../../engine/assets/gpu-cache.ts';
import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type { createToneGrade } from '../../render-kit/stack/features/tone-grade.ts';
import type { PrecipitationDesc } from '../../render-kit/world/map-environment.ts';
import type { MatchData } from './resolve.ts';
import type { SimFiles } from './sim/sim-files.ts';
import type { SceneView } from './world/match-scene-objects.ts';
import type { Precipitation } from './world/precipitation.ts';

import { DEBUG_BUILD } from '../../debug/debug-build.ts';
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { backendIdOf } from '../../engine/backends/backend.ts';
import { createDisposer } from '../../engine/disposer.ts';
import {
  loadTextureSelections,
  selectedTexture
} from '../../engine/ktx-textures.ts';
import {
  applyPlayerGraphics,
  readSavedPlayerSettings
} from '../../engine/player-settings.ts';
import {
  disposeShapeResources,
  loadBotModel
} from '../../render-kit/shapes/shape-template.ts';
import { DETAIL_VIEWPORT_WIDTH } from '../../render-kit/shapes/static-detail.ts';
import { mapEmittersOf } from '../../render-kit/stack/features/local-lights/static-emitters.ts';
import { modernRainRule } from '../../render-kit/stack/features/particles/particle-params.ts';
import {
  DISTURBER_STRIDE,
  IMPACT_BURST_RADIUS,
  MAX_DISTURBERS
} from '../../render-kit/stack/features/volumetrics/ground-fog-params.ts';
import {
  createGraphicsSettings,
  type GraphicsSettings,
  readDeviceFacts
} from '../../render-kit/stack/graphics-settings.ts';
import { terrainHeightAt } from '../../render-kit/stack/interior-ambient.ts';
import {
  activeLook,
  modernSunInto
} from '../../render-kit/stack/modern-look.ts';
import { createRenderStack } from '../../render-kit/stack/render-stack.ts';
import { fogLookParams } from '../../render-kit/stack/sky-look.ts';
import { fogColor } from '../../render-kit/stack/sky.ts';
import { createFoliage } from '../../render-kit/world/foliage.ts';
import {
  loadMapWorld,
  type MapWorldInputs
} from '../../render-kit/world/map-world.ts';
import { readMissionWall } from '../../render-kit/world/mission-area-wall.ts';
import { createUnderwaterSync } from '../../render-kit/world/underwater-filter.ts';
import {
  WORLD_CANVAS_HEIGHT,
  WORLD_CLOCK_MS,
  WORLD_CLOCK_S,
  WORLD_DETAIL_HEIGHT,
  WORLD_VIEW_CELLS
} from '../../render-kit/world/world-view-cells.ts';
import {
  applyMatchFarPlane,
  applyMatchFov
} from '../../renderer/dev-camera.ts';
import {
  botFootTriggers,
  type BotPresentationData,
  canonicalActions
} from './data/bot-presentation.ts';
import { sceneryOf } from './world/map-scenery.ts';
import { loadMatchReplicas } from './world/match-replicas.ts';
import { loadMatchSceneObjects } from './world/match-scene-objects.ts';
import { createPrecipitation } from './world/precipitation.ts';
import { createProjectedShadows } from './world/projected-shadow-view.ts';
import { createSnowWind } from './world/snow-wind.ts';

/** The model, DSQ actions and footprint triggers shared by instances of one PlayerData. */
type MatchBotTemplate = {
  actions: readonly number[];
  model: Awaited<ReturnType<WorldParts['loadBotModel']>>;
  triggers: ReturnType<typeof botFootTriggers>;
  url: string;
};

const log = createLogger().scope('match');

/** The converted `Bot01Shape` the match loads. */
export const BOT_SHAPE_URL = gameFileUrl('bot01.ktx2.glb');
/** Converted shape corresponding to the registered PlayerData shape directory. */
export const botShapeUrl = (shapePath: string) =>
  gameFileUrl(`${shapePath}player.ktx2.glb`);

/** Which builds the debug params apply to. */
export type WorldBuild = Readonly<{
  /** A debug build: the interior-haze switch and the preset apply. */
  debug: boolean;
  /** A dev server with the `?debug` session: the fog and terrain switches apply. */
  performance: boolean;
}>;

/** The switches a match's debug params turn, as the world reads them. */
export type WorldSwitches = Readonly<{
  /** The haze starts here (a dev override); `undefined` leaves the map's. */
  devFogStart: number | undefined;
  /** The full-resolution terrain with the per-fragment detail weight. */
  fullTerrain: boolean;
  /** Interiors drawn black under the haze. */
  interiorHazeOnly: boolean;
  /** Whether the Modern preset is asked for. */
  modern: boolean;
  /** Cloud layers the environment loads before the lever registry installs. */
  previewLayers: number;
}>;

/** The kit's map world. */
type LoadedWorld = Exclude<Awaited<ReturnType<typeof loadMapWorld>>, Error>;

/** The render stack the world is built on. */
type Stack = Exclude<ReturnType<typeof createRenderStack>, Error>;

/** A tone grade that was created (the module hands back an error when it cannot be). */
type ToneGrade = Exclude<ReturnType<typeof createToneGrade>, Error>;

/** Returned when a part of the world could not be built. */
export class MatchWorldError extends Error {
  override name = 'MatchWorldError';
}

/**
 * The debug switches of the world, read from the match's params: none comes from a URL (the page read its address into
 * the params). The fog, terrain and cloud switches need the debug session, the interior haze and the preset a debug
 * build; a production build leaves all of them off.
 */
// spec: docs/specs/game/scenes/match.md#params
export const readWorldSwitches = (
  debug: Pick<
    MatchData['params']['debug'],
    | 'fogStart'
    | 'fullTerrain'
    | 'interiorHazeOnly'
    | 'preset'
    | 'skyCloudPreview'
  >,
  build: WorldBuild
): WorldSwitches => ({
  devFogStart:
    build.performance && debug.fogStart !== null ? debug.fogStart : undefined,
  fullTerrain: build.performance && debug.fullTerrain,
  interiorHazeOnly: build.debug && debug.interiorHazeOnly,
  modern: build.debug && debug.preset === 'modern',
  previewLayers: debug.skyCloudPreview
});

/** The parts of the world that need a GPU, a network or a file: the real ones by default, fakes in a test. */
export type WorldParts = Readonly<{
  createFoliage: typeof createFoliage;
  createPrecipitation: typeof createPrecipitation;
  createProjectedShadows: typeof createProjectedShadows;
  createRenderStack: typeof createRenderStack;
  loadBotModel: typeof loadBotModel;
  loadMapWorld: typeof loadMapWorld;
  loadMatchReplicas: typeof loadMatchReplicas;
  loadMatchSceneObjects: typeof loadMatchSceneObjects;
  /** Loads a selected texture through the renderer's loader (`WorldTextures.loadTexture`). */
  loadPackTexture: (textures: WorldTextures, url: string) => Promise<Texture>;
  loadTextureSelections: typeof loadTextureSelections;
}>;

/** The real parts. */
const REAL_PARTS: WorldParts = {
  createFoliage,
  createPrecipitation,
  createProjectedShadows,
  createRenderStack,
  loadBotModel,
  loadMapWorld,
  loadMatchReplicas,
  loadMatchSceneObjects,
  /** The renderer's loader: the pack's KTX2 choice at the texture quality, top row first. */
  loadPackTexture: (textures, url) => textures.loadTexture(url),
  loadTextureSelections
};

/** The match's world. */
export type MatchWorld = Readonly<{
  /** Whether the match is running the Modern preset, and which preset is active. */
  activePresetId: () => string;
  botModels: ReadonlyMap<string, MatchBotTemplate>;
  camera: PerspectiveCamera;
  /** Releases everything the world created, last created first. Idempotent. */
  dispose: () => void;
  /** The sky, the water and their tuning. */
  environment: LoadedWorld['environment'];
  /** The frame's last step of the world: the tone grade and the projected shadows. */
  finish: () => void;
  foliage:
    | Exclude<Awaited<ReturnType<WorldParts['createFoliage']>>, Error>
    | undefined;
  /** The graphics settings over this world's pipeline (ADR 0050); every setting starts at `classic`. */
  graphics: GraphicsSettings;
  /** The map world's inputs, kept for the kit check (`debug/kit-frame.ts`). */
  inputs: Omit<MapWorldInputs, 'shadowReceiver'>;
  interiors: LoadedWorld['interiors'];
  lighting: Stack['lighting'];
  pipeline: Stack['pipeline'];
  /** Plants the restart check's known leak (a debug build asked for one), else does nothing. */
  plantLeak: (target: Scene) => void;
  precipitation: readonly Precipitation[];
  projectedShadows: ReturnType<WorldParts['createProjectedShadows']>;
  replicas: Exclude<
    Awaited<ReturnType<WorldParts['loadMatchReplicas']>>,
    Error
  >;
  scene: Scene;
  sceneObjects: Exclude<
    Awaited<ReturnType<WorldParts['loadMatchSceneObjects']>>,
    Error
  >;
  /** Switches to a preset by id (`classic` or `modern`) and returns the active id; a refused switch is logged. */
  setPreset: (id?: string) => string;
  /** Receives every simulation wind report on maps with snow. */
  snowWind?: ReturnType<typeof createSnowWind>;
  stack: Stack;
  statics: LoadedWorld['statics'];
  switches: WorldSwitches;
  /** Keeps the underwater filter stage in step with the eye (after the water has placed it). */
  syncFilter: () => void;
  terrain: LoadedWorld['terrain'];
  /** The tone grade once its module has arrived (debug builds), else `undefined`. */
  toneGrade: () => ToneGrade | undefined;
  /**
   * The world's frame: the map world's update at this camera, the scene objects, and the drops in the sky's wind. Takes the
   * view as a stable function, called after the map world has updated (where the body called it).
   */
  update: (
    snapshot: RenderSnapshot,
    sceneView: SceneViewOf,
    viewport: WorldViewport,
    horizontalFov: number
  ) => void;
  /**
   * {@link update} with the horizontal field of view read from `applied.horizontal` instead of an argument: a double read
   * from a field and passed to a call that is not inlined is a new heap number every frame (T-400). The same writes.
   */
  updateFrom: (
    snapshot: RenderSnapshot,
    sceneView: SceneViewOf,
    viewport: WorldViewport,
    applied: { readonly horizontal: number }
  ) => void;
  /** The map world's per-frame view cells (`WORLD_*`), refilled each frame. */
  view: Float64Array;
}>;

/** What the world is built from. */
export type MatchWorldInputs = Readonly<{
  /** The animation clock the water and the scene objects read, in seconds; the match sets it once per frame. */
  clock: { readonly seconds: number };
  /** The match `resolve` returned. */
  data: MatchData;
  /** Whether this is a debug build (the Modern switch, the tone grade and the planted leak exist only there). */
  debugBuild?: boolean;
  /** Whether the `?debug` session is on in a dev server. */
  debugPerformance: boolean;
  /** The files the match boots from. */
  files: SimFiles;
  /** The engine's GPU content cache: the bot template is leased from it and given back by the world's disposer. */
  gpu: GpuContentCache;
  /** The dev server's manifest: which maps have a baked terrain light. */
  manifest: Pick<DevManifest, 'lightmaps'>;
  /** The Classic preset the match starts on. */
  preset: GraphicsPreset;
  /** The page's one renderer. */
  renderer: WebGPURenderer;
  /** The renderer's texture and shape loader (its one KTX2 loader, the texture quality). */
  textures: WorldTextures;
}>;

/** What a frame hands the world: a stable function that builds the scene view, called at the point the body called it. */
export type SceneViewOf = (snapshot: RenderSnapshot) => SceneView;

/** The size of the drawing surface, as the world reads it. */
export type WorldViewport = Readonly<{
  deviceHeight: number;
  deviceWidth: number;
}>;

/**
 * Builds the world, in the order of the body that came before it, or returns the failure that stopped it after releasing
 * what was built (the renderer is the engine's and is never freed here).
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createMatchWorld = async (
  inputs: MatchWorldInputs,
  parts: WorldParts = REAL_PARTS
): Promise<Error | MatchWorld> => {
  const { clock, data, files, gpu, manifest, preset, renderer, textures } =
    inputs;
  // A production build replaces `import.meta.env.MODE` statically, so this folds to `false` there and the minifier
  // drops the debug-only dynamic imports below (the tone grade, the planted leak); `inputs.debugBuild ?? DEBUG_BUILD`
  // alone does not fold, and their chunks shipped (INV-LEVERS-001; B4 levers, 2026-11-18). Tests leave MODE unset.
  const debugBuild =
    import.meta.env.MODE !== 'production' && (inputs.debugBuild ?? DEBUG_BUILD);
  const { map } = data.params;
  const debugParams = data.params.debug;
  const { content, mapEnvironment, terrainData } = files;
  const placement = mapEnvironment.terrain;
  const switches = readWorldSwitches(debugParams, {
    debug: debugBuild,
    performance: inputs.debugPerformance
  });
  // Everything the world creates is registered here, in creation order; `dispose` runs it last created first.
  const scope = createDisposer();

  /** Releases what was built so far and hands the failure back. */
  const fail = (error: Error) => {
    scope.dispose();

    return error;
  };

  /** Turns a rejection into a world error. */
  const asError = (error: unknown) =>
    error instanceof Error ? error : new MatchWorldError(String(error));

  if (debugBuild) {
    const requested = debugParams.preset;

    if (requested !== null && requested !== 'classic' && requested !== 'modern')
      console.warn('preset parameter ignored', { requested });
  }

  const selections = await parts.loadTextureSelections().catch(asError);

  if (selections instanceof Error) return fail(selections);

  /** Loads a selected texture through the renderer's loader. */
  const loadTexture = (url: string) => parts.loadPackTexture(textures, url);
  // The scene holds the sky, the light, the terrain and one holder per entity; the projected shadows draw from it (T-216).
  const scene = new Scene();
  const camera = new PerspectiveCamera(55, 16 / 9, 0.1, 6000);

  // The original's 90 degrees horizontal at every aspect (T-131, ADR 0018 Decision 7 d).
  applyMatchFov(camera);
  // The original's far plane is the sky's visible distance: `GameProcessCameraQuery` `bin:0x4840e0` stores [sky+0xe44]
  // as farPlane at `0x484162`, 1000 without a sky (T-279).
  applyMatchFarPlane(camera, mapEnvironment.sky.visibleDistance);

  // The lighting, the fog model and the pipeline from the Classic preset (render-kit.md, T-368).
  const stackDisposer = createDisposer();

  scope.add(stackDisposer.dispose);

  const stack = parts.createRenderStack(
    { camera, disposer: stackDisposer, renderer, scene },
    preset,
    {
      ...(switches.devFogStart === undefined
        ? {}
        : { fogStart: switches.devFogStart }),
      sky: mapEnvironment.sky,
      sun: mapEnvironment.sun
    }
  );

  if (stack instanceof Error) return fail(stack);

  const { lighting, pipeline } = stack;
  // Generated material maps (normal, roughness, height) bind to the lit world materials at the scene's texture quality;
  // nothing loads while every channel is off (`engine/textures/material-maps.ts`).
  lighting.setMaterialMapBinder(textures.materialMaps);
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  /** Whether this renderer draws Classic only, so no switch or debug seam may ask it for Modern. */
  const classicOnly = backendIdOf(renderer) === 'webgl2';
  // spec: docs/modern-rendering/quality-tiers.md#levers
  // The per-setting graphics state (ADR 0050): resolved once per change, never per frame; the built part reaches the
  // pipeline through `setFeatures`, the rest is reported "not built".
  const initialBloom = (switches.modern && !classicOnly ? modern : preset)
    .features.bloom?.strength;
  const graphics = createGraphicsSettings({
    ...(initialBloom === undefined ? {} : { initialBloom }),
    device: readDeviceFacts(renderer as Parameters<typeof readDeviceFacts>[0]),
    initialTextureQuality: textures.quality(),
    // The fog is the stack's (T-455): a Volumetrics level above `classic` draws the Modern layers.
    // View distance (T-465) is the stack's too: the far plane, the mission haze and the sky it scales.
    target: {
      ...pipeline,
      setFog: stack.setFog,
      setGeometryDetail: stack.setGeometryDetail,
      /** Starts background replacements without suspending the graphics transaction or the game loop. */
      setTextureQuality: (level) => {
        textures.setQuality?.(level);
        return undefined;
      },
      setViewDistance: stack.setViewDistance
    }
  });
  // The original's projected shadows (T-216): the stock `Shadow` class, drawn over the terrain by the lightmap material.
  const projectedShadows = parts.createProjectedShadows({
    haze: stack.fog.hazeInto,
    /** The sun's travel direction in Torque axes: the stock shadow light. */
    // ADR 0057: the light's direction now (the Modern sun under the real-time model).
    lightDirection: () => lighting.liveSunDirection,
    renderer,
    scene
  });

  scope.add(projectedShadows.dispose);

  // The terrain, the sky and the water, the statics and the interiors, built by the kit (render-kit.md, T-368).
  const worldDisposer = createDisposer();

  scope.add(worldDisposer.dispose);

  const worldInputs = {
    content,
    environment: mapEnvironment,
    fullTerrain: switches.fullTerrain,
    interiorHazeOnly: switches.interiorHazeOnly,
    lightmap: manifest.lightmaps.includes(map),
    loadTexture,
    map,
    previewLayers: switches.previewLayers,
    selections,
    terrainData,
    textures
  };
  const world = await parts.loadMapWorld(stack, worldDisposer, {
    ...worldInputs,
    shadowReceiver: projectedShadows.receiver
  });

  if (world instanceof Error) return fail(world);

  const { environment, interiors, statics, terrain } = world;
  const definitions = (
    content as { bots?: Record<string, BotPresentationData> }
  ).bots;
  const botModels = new Map<string, MatchBotTemplate>();
  for (const botDef of data.setup.type === 'sandbox'
    ? files.keys.bots
    : data.setup.clients.map((c) => c.botDef)) {
    if (botModels.has(botDef)) continue;
    const definition = definitions?.[botDef];
    if (!definition)
      return fail(new MatchWorldError(`Missing player definition ${botDef}`));
    const url = botShapeUrl(definition.shapePath);
    const model = await parts
      .loadBotModel(
        url,
        textures,
        lighting,
        gpu,
        undefined,
        stack.geometryDetail
      )
      .catch(asError);
    if (model instanceof Error) return fail(model);
    scope.add(model.dispose);
    const actions = canonicalActions(definition);
    botModels.set(botDef, {
      actions,
      model,
      triggers: botFootTriggers(actions, model.clip),
      url
    });
  }

  const replicas = await parts
    .loadMatchReplicas(content, data.setup.mapId, textures, lighting)
    .catch(asError);

  if (replicas instanceof Error) return fail(replicas);
  scope.add(() => {
    replicas.dispose();
  });

  // The ambient dirigible movie and the `outdoorflash` static shapes (T-110), read from the map's data (T-194), and
  // the map's sun flare.
  const scenery = sceneryOf(mapEnvironment);

  if (scenery instanceof Error) return fail(scenery);

  // The map's precipitation (T-196): iceland's `Precipitation(Rainz)` (`iceland.mis:640`), none on world_1. Its drop
  // texture is the datablock's (`rain.webp`); a missing texture leaves the map without drops, it never stops the match.
  const precipitation: Precipitation[] = [];
  // T-465: each Classic rain's rule and drop texture, so a Particle quality level can build the Modern streaks from them.
  const snow: Precipitation[] = [];
  const classicRain: Precipitation[] = [];
  const rainSources: { rule: PrecipitationDesc; texture: Texture }[] = [];

  scope.add(() => {
    for (const drops of precipitation) drops.dispose();
  });
  for (const { rule } of mapEnvironment.precipitation) {
    const dropTexture = await loadTexture(
      gameFileUrl(`environment/${rule.dropTexture.split('/').pop() ?? ''}.webp`)
    ).catch(asError);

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
    const snowGround =
      rule.snow && terrainData !== undefined && placement !== undefined
        ? {
            heights: terrainData.heights,
            terrain: placement,
            waters: mapEnvironment.waters
          }
        : undefined;
    const drops = parts.createPrecipitation(
      rule,
      dropTexture,
      undefined,
      undefined,
      snowGround
    );

    precipitation.push(drops);
    if (rule.snow) snow.push(drops);
    else {
      classicRain.push(drops);
      rainSources.push({ rule, texture: dropTexture });
    }
  }

  // The mission area's wall (T-207, `bin:0x497cc0`): the selected map's `MissionArea`, not a fixed map's.
  const missionWall = readMissionWall(content, map);

  if (missionWall instanceof Error) return fail(missionWall);

  const sceneObjects = await parts
    .loadMatchSceneObjects(textures, lighting, {
      flare: mapEnvironment.flare,
      ...(missionWall === undefined ? {} : { missionWall }),
      scenery,
      // ADR 0057: the flare follows the light's direction now (updated in place), the mission's under Classic.
      sun: { direction: lighting.liveSunDirection },
      visibleDistance: mapEnvironment.sky.visibleDistance
    })
    .catch(asError);

  if (sceneObjects instanceof Error) return fail(sceneObjects);
  scope.add(() => {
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
          gameFileUrl(
            `environment/${foliageFile.split('/').pop() ?? foliageFile}`
          )
        ).catch(asError);

  if (foliageTexture instanceof Error) return fail(foliageTexture);
  scope.add(() => {
    foliageTexture?.dispose();
  });

  const foliage =
    replicator === undefined ||
    foliageTexture === undefined ||
    terrainData === undefined ||
    placement === undefined
      ? undefined
      : await parts.createFoliage(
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

  if (foliage instanceof Error) return fail(foliage);
  if (foliage !== undefined) {
    // The billboards' geometry and material are this scene's (T-390): a match loaded again leaves nothing of them behind.
    scope.add(() => {
      disposeShapeResources(foliage.mesh);
    });
  }

  let activePreset = preset;

  if (switches.modern && !classicOnly) {
    const next = resolve({ base: 'modern' }, {});

    if (
      !(next instanceof Error) &&
      pipeline.setFeatures(next.features) === undefined
    )
      activePreset = next;
  }

  // Debug look development (`features/tone-grade.ts`): the `tone` and `grade` levers on the Modern output. Loaded only in
  // a debug build; the match may end before the module arrives, so a closed match drops it.
  let toneGrade: ToneGrade | undefined;
  let toneGradeClosed = false;

  scope.add(() => {
    toneGradeClosed = true;
    toneGrade?.dispose();
    toneGrade = undefined;
  });
  if (debugBuild) {
    void import('../../render-kit/stack/features/tone-grade.ts').then(
      (module) => {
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
      }
    );
  }

  // The restart check's positive control (T-220): `?leak` makes each restart leak a mesh, an interval and a listener.
  let planted: ((target: Scene) => void) | undefined;
  const { leak } = debugParams;

  if (debugBuild && leak !== null) {
    void import('../../debug/planted-leak.ts').then((module) => {
      planted = module.plantLeak;
      module.plantFrameAllocation(scene, leak);
    });
  }

  // spec: docs/modern-rendering/clouds.md#wiring-into-the-match
  // The Modern sky's facts of this map (T-460): its horizon, its sun, its sky box, and the Classic sky's switches it
  // turns off while built. Nothing is built until a Clouds quality level above `classic` asks.
  const skyHorizon = fogColor(mapEnvironment.sky.fogColor);

  pipeline.setSkyHost({
    classicSky: environment.tuning.sky,
    // The sky-to-fog hook (T-460): the Modern fog follows a lever-moved sun's horizon.
    /** Hands the Modern sky's horizon tint to the Modern fog (T-460). */
    fogTint: (tint) => {
      stack.fog.modern.setSkyTint(tint);
    },
    // The sky bakes at a fixed height (ADR 0025 R6); the maps' ground is near y = 0 (HYPOTHESIS: the heightfield mean).
    groundHeight: 0,
    horizon: [skyHorizon.r, skyHorizon.g, skyHorizon.b],
    map,
    // ADR 0057: the Modern sky anchors its colours at the look's Modern sun (the sun the real-time model lights with),
    // so a raised sun keeps the mission's horizon and mood instead of brightening the whole sky.
    missionSun: {
      ...mapEnvironment.sun,
      direction: modernSunInto(
        [0, 0, 0],
        mapEnvironment.sun.direction,
        mapEnvironment.sun.direction,
        activeLook
      )
    },
    sky: {
      fogVolumes: mapEnvironment.sky.fogVolumes,
      visibleDistance:
        mapEnvironment.sky.visibleDistance *
        mapEnvironment.sky.visibleDistanceMod
    }
  });
  // The original clears the viewport to the fog colour before the sky box (`Sky::renderObject`, `sky.cc:619`).
  scene.background = environment.background;
  scene.add(
    ...lighting.objects,
    ...(terrain === undefined ? [] : [terrain.mesh]),
    statics.group,
    interiors.group,
    sceneObjects.group,
    ...(foliage === undefined ? [] : [foliage.mesh]),
    ...environment.objects,
    ...precipitation.map((drops) => drops.mesh)
  );
  // T-459: the water blocks' reflection hooks and the sky the reflection cube renders (no hook while Classic).
  scope.add(pipeline.reflections.attach(environment.reflections));
  // T-461: the blocks' Modern liquid hooks (none while Classic).
  scope.add(pipeline.liquids.attach({ surfaces: environment.liquids }));
  // T-465: the sky box, its bans and cloud layers scale with View distance about the camera (scale 1 in Classic).
  scope.add(stack.scaleWithView(environment.reflections.sky));
  // T-465: a storm map (a `Lightning`) gets the Modern flash: its map, lights and lift.
  if (mapEnvironment.lightning.length > 0)
    scope.add(pipeline.particles.attachStorm());
  // T-465: the map's rain as Particle quality draws it: the original's drops at `classic`, else none (the composite) or
  // the same rule as Modern streaks at the level's count, built here and freed on the next mode or the world's end.
  // The frame below advances whichever drops are drawn (`drawnPrecipitation`).
  const modernRain: Precipitation[] = [];
  let drawnPrecipitation: readonly Precipitation[] = precipitation;
  /** Frees the Modern streaks. */
  const dropModernRain = () => {
    for (const drops of modernRain) {
      drops.mesh.removeFromParent();
      drops.dispose();
    }

    modernRain.length = 0;
  };

  scope.add(dropModernRain);
  for (const drops of snow)
    scope.add(pipeline.particles.attachSnow(drops.setSnowLook));
  if (rainSources.length > 0) {
    const [first] = rainSources;

    scope.add(
      pipeline.particles.attachRain({
        // `maxSpeed` is metres per 32 ms tick (`spawnDrop`).
        fallSpeed: ((first?.rule.maxSpeed ?? 0.5) * 1000) / 32,
        /** Draws the map's rain in the mode Particle quality asks for. */
        setMode: (mode) => {
          dropModernRain();
          for (const drops of classicRain)
            drops.mesh.visible = mode.kind === 'classic';
          if (mode.kind === 'streaks') {
            for (const { rule, texture } of rainSources) {
              const drops = parts.createPrecipitation(
                modernRainRule(rule, mode.drops),
                texture,
                undefined,
                mode
              );

              modernRain.push(drops);
              scene.add(drops.mesh);
            }
          }

          drawnPrecipitation =
            mode.kind === 'classic' ? precipitation : [...snow, ...modernRain];

          return undefined;
        }
      })
    );
  }
  // Shadows are off (`lighting.setShadows(false)` is the state it starts in); the roles are what they will do when on.
  if (terrain !== undefined)
    lighting.register(terrain.mesh, { cast: true, receive: true });
  lighting.register(statics.group, { cast: true, receive: true });
  // T-454: the interiors and the scene objects cast and receive the sun's cascades; the foliage's alpha-tested
  // billboards cast (r187 carries `alphaTest` and the map's alpha into the shadow pass) and, unlit, receive nothing.
  lighting.register(interiors.group, { cast: true, receive: true });
  lighting.register(sceneObjects.group, { cast: true, receive: true });
  if (foliage !== undefined)
    lighting.register(foliage.mesh, { cast: true, receive: false });
  // T-458: the static world the Modern ambient's BVH and bakes trace: the terrain block, the statics and the interiors
  // (never the scene objects, which move, nor the foliage cut-outs). Nothing is built until a mix asks for it.
  pipeline.setStaticWorld({
    horizon: [
      stack.fog.colorLinear.r,
      stack.fog.colorLinear.g,
      stack.fog.colorLinear.b
    ],
    roots: [statics.group, interiors.group],
    ...(terrainData === undefined || placement === undefined
      ? {}
      : {
          terrain: {
            heights: terrainData.heights,
            origin: placement.position,
            squareSize: placement.squareSize
          }
        })
  });
  scope.add(() => {
    pipeline.setStaticWorld(undefined);
  });
  // T-541: terrain heightfield and water regions for the low-lying ground fog sheet on opt-in maps.
  if (terrainData !== undefined && placement !== undefined) {
    pipeline.volumetrics.setGroundFogTerrain({
      emptySquares: placement.emptySquares,
      heights: terrainData.heights,
      origin: placement.position,
      squareSize: placement.squareSize,
      waters: mapEnvironment.waters
    });
    scope.add(() => {
      pipeline.volumetrics.setGroundFogTerrain(undefined);
    });
  }
  // T-463: the map's static emitters (lava blocks, hot rock), placed once from the emissive decisions; read every frame
  // by the Modern local lights from Shadow quality `low` up, never in Classic (lighting-shadows.md "Local lights as built").
  // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
  const terrainEmitters =
    terrainData === undefined || placement === undefined
      ? []
      : mapEmittersOf({
          /** The terrain height under a Torque (x, y). */
          heightAt: (x, y) =>
            terrainHeightAt(
              terrainData.heights,
              placement.squareSize,
              placement.position,
              x,
              y
            ),
          liquids: mapEnvironment.waters,
          terrain: {
            alphaMaps: terrainData.alphaMaps,
            materials: terrainData.materials,
            origin: placement.position,
            squareSize: placement.squareSize
          }
        });
  pipeline.localLights.setStatics([
    ...sceneObjects.staticEmitters,
    ...terrainEmitters
  ]);
  scope.add(() => {
    pipeline.localLights.setStatics([]);
  });

  // Prepare the composite before the combat kit arrives. Enabling its camera layer later only writes the uniform.
  pipeline.setExactAdditive(false);

  /** The match owns one filter stage. Crossing the surface changes its uniform. */
  // The original's filter at every level (owner, 2026-11-29, T-517 Part H); the `fog.modernUnderwater` lever switches the
  // Modern fog's underwater layer list in its place (T-455, fog.md "Underwater").
  // spec: docs/modern-rendering/fog.md#underwater
  const underwaterFilter = createUnderwaterSync(pipeline, {
    /** Whether the Modern underwater medium replaces the filter now (no allocation: read every frame). */
    active: () =>
      fogLookParams.modernUnderwater && stack.fogModel() === 'layers',
    /** Switches the fog's layer list to the underwater medium, or back. */
    setSubmerged: (submerged) => {
      stack.fog.modern.setSubmerged(submerged);
    }
  });
  const snowWind = snow.length > 0 ? createSnowWind() : undefined;
  // spec: docs/modern-rendering/quality-tiers.md#player-preferences
  // A benchmark scene starts from a clean transient baseline and never reads or mutates saved player settings.
  const playerSettings =
    data.benchmark === true ? undefined : readSavedPlayerSettings();
  if (
    playerSettings !== undefined &&
    !(debugBuild && debugParams.preset !== null)
  ) {
    const applied = applyPlayerGraphics(graphics, playerSettings);
    if (applied instanceof Error) {
      log.warn('player graphics settings unavailable', {
        message: applied.message
      });
    } else if (!playerSettings.shadows) {
      projectedShadows.setEnabled(false);
    }
  }
  /** The sky's wind velocity this frame, Torque axes (one array for the match). */
  const skyWind: [number, number, number] = [0, 0, 0];
  /** A projectile's ground fog brush radius, as a share of a bot's (T-541). */
  const PROJECTILE_FOG_BRUSH = 0.6;
  /** Packed bot render positions (`x, y, z, radiusScale` in scene axes) for ground fog disturbance trails (T-541). */
  const groundFogDisturbers = new Float32Array(
    MAX_DISTURBERS * DISTURBER_STRIDE
  );
  /** The map world's view cells (`WORLD_*`), refilled each frame. */
  const view = new Float64Array(WORLD_VIEW_CELLS);

  /** The horizontal field of view {@link MatchWorld.update} hands to {@link updateFrom}: one object, rewritten per call. */
  const fov = { horizontal: 0 };
  /** The world part of a frame, the field of view read from `applied` (T-400). */
  const updateFrom: MatchWorld['updateFrom'] = (
    snapshot,
    sceneView,
    viewport,
    applied
  ) => {
    view[WORLD_CANVAS_HEIGHT] = renderer.domElement.height;
    view[WORLD_DETAIL_HEIGHT] =
      viewport.deviceWidth > 0
        ? (DETAIL_VIEWPORT_WIDTH * viewport.deviceHeight) / viewport.deviceWidth
        : 600;
    world.update(camera, clock, view);
    view[WORLD_CLOCK_S] = clock.seconds;
    sceneObjects.updateFrom(view, WORLD_CLOCK_S, sceneView(snapshot));
    // The drops advance by the frame's time around this frame's eye, in the sky's wind (T-196).
    const { windDirection, windSpeed } = snapshot.hud;
    // One store per branch: a merged `windSpeed > 0 ? windSpeed : 0` is a double the optimised code boxes (T-330).
    if (windSpeed > 0) {
      skyWind[0] = windDirection[0] * windSpeed;
      skyWind[1] = windDirection[1] * windSpeed;
      skyWind[2] = windDirection[2] * windSpeed;
    } else {
      skyWind[0] = windDirection[0] * 0;
      skyWind[1] = windDirection[1] * 0;
      skyWind[2] = windDirection[2] * 0;
    }
    const snowTravel = snowWind?.draw(snapshot);
    // T-541: pack live bot, projectile and item render positions (Torque -> scene) for the ground fog disturbance pass, zero allocation.
    const entities = snapshot.entities;
    const alpha = snapshot.alpha;
    let disturberCount = 0;

    for (
      let index = 0;
      index < entities.length && disturberCount < MAX_DISTURBERS;
      index += 1
    ) {
      const entity = entities[index];

      if (entity === undefined) continue;

      const isBot = entity.kind === 'bot' && entity.life === 'alive';
      const isProjectile = entity.kind === 'projectile';

      // Bots, projectiles and items (care packages, crates): every moving solid. Static scenery never stirs the fog.
      if (!isBot && !isProjectile && entity.kind !== 'item') continue;

      const [px, py, pz] = entity.prev.position;
      const [cx, cy, cz] = entity.curr.position;
      const tx = px + (cx - px) * alpha;
      const ty = py + (cy - py) * alpha;
      const tz = pz + (cz - pz) * alpha;
      const base = disturberCount * DISTURBER_STRIDE;

      // Torque `(x, y, z)` -> scene `(x, z, -y)`.
      groundFogDisturbers[base] = tx;
      groundFogDisturbers[base + 1] = tz;
      groundFogDisturbers[base + 2] = -ty;
      groundFogDisturbers[base + 3] = isProjectile ? PROJECTILE_FOG_BRUSH : 1;
      groundFogDisturbers[base + 4] = entity.id;
      groundFogDisturbers[base + 5] = isProjectile ? IMPACT_BURST_RADIUS : 0;
      disturberCount += 1;
    }

    pipeline.volumetrics.setDisturbers(groundFogDisturbers, disturberCount);
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < drawnPrecipitation.length; index += 1) {
      drawnPrecipitation[index]?.update(
        renderer,
        clock.seconds,
        camera,
        skyWind,
        applied.horizontal,
        snowTravel
      );
    }
  };

  return {
    /** The id of the preset the pipeline runs. */
    activePresetId: () => activePreset.id,
    botModels,
    camera,
    dispose: scope.dispose,
    environment,
    /** The last step of the world in a frame: the tone grade, then the projected shadows at the frame clock. */
    finish: () => {
      // The look levers run on any Modern output: the debug preset, or a real-time frame (ADR 0051).
      toneGrade?.sync(
        activePreset.id === 'modern' ||
          graphics.current().params['lighting.model'] === 'realtime'
      );
      view[WORLD_CLOCK_MS] = clock.seconds * 1000;
      projectedShadows.update(camera, view);
    },
    foliage,
    graphics,
    inputs: worldInputs,
    interiors,
    lighting,
    pipeline,
    /** Plants the known leak when one was asked for. */
    plantLeak: (target) => {
      planted?.(target);
    },
    precipitation,
    ...(snowWind === undefined ? {} : { snowWind }),
    projectedShadows,
    replicas,
    scene,
    sceneObjects,
    /** Switches the preset by id; a refused switch is logged. */
    setPreset: (id) => {
      if (id !== undefined && id !== activePreset.id) {
        const next =
          id === 'modern' && classicOnly
            ? new Error('the WebGL 2 fallback draws Classic only')
            : id === 'classic' || id === 'modern'
              ? resolve({ base: id }, {})
              : new Error(`unknown preset ${id}`);
        const failure =
          next instanceof Error ? next : pipeline.setFeatures(next.features);

        if (failure === undefined && !(next instanceof Error))
          activePreset = next;
        else console.warn('preset ignored', { requested: id });
      }

      return activePreset.id;
    },
    stack,
    statics,
    switches,
    /** Keeps the underwater stage in step with the eye. */
    syncFilter: () => {
      underwaterFilter.sync(environment.eyeFilter());
    },
    terrain,
    /** The tone grade once loaded. */
    toneGrade: () => toneGrade,
    /** The world part of a frame. */
    update: (snapshot, sceneView, viewport, horizontalFov) => {
      fov.horizontal = horizontalFov;
      updateFrom(snapshot, sceneView, viewport, fov);
    },
    updateFrom,
    view
  };
};
