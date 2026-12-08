import { classic } from '@botzin/graphics-presets/preset';
import { Group, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';

import type { Disposer } from '../../engine/disposer.ts';
import type { LobbyActor } from './actor.ts';
import type { LobbyPack } from './assets.ts';

import {
  devManifest,
  loadTerrainData
} from '../../engine/assets/dev-assets.ts';
import { createGpuContentCache } from '../../engine/assets/gpu-cache.ts';
import {
  fetchWorldAsset,
  requireWorldAsset
} from '../../engine/assets/world-asset-url.ts';
import { createRenderer } from '../../engine/backends/create-renderer.ts';
import { DEFAULT_GPU_BUDGET_BYTES } from '../../engine/engine.ts';
import { createFrameLimiter } from '../../engine/frame-limiter.ts';
import {
  createKtxLoader,
  loadTextureSelections,
  parseTextureSelections
} from '../../engine/ktx-textures.ts';
import { readTextureQuality } from '../../engine/player-graphics.ts';
import {
  createWorldTextures,
  NO_TEXTURE_VARIANTS
} from '../../engine/textures/world-textures.ts';
import {
  createGraphicsSettings,
  readDeviceFacts,
  type RendererFacts
} from '../../render-kit/stack/graphics-settings.ts';
import {
  createInteriorProbe,
  terrainHeightAt
} from '../../render-kit/stack/interior-ambient.ts';
import { createRenderStack } from '../../render-kit/stack/render-stack.ts';
import { fogColor } from '../../render-kit/stack/sky.ts';
import {
  readMapEnvironment,
  terrainRoute
} from '../../render-kit/world/map-environment.ts';
import { loadMapWorld } from '../../render-kit/world/map-world.ts';
import {
  WORLD_CANVAS_HEIGHT,
  WORLD_DETAIL_HEIGHT,
  WORLD_VIEW_CELLS
} from '../../render-kit/world/world-view-cells.ts';
import { loadLobbyActor } from './actor.ts';
import { readLobbyJson } from './assets.ts';
import { type LobbyChoices, type lobbyLocation } from './catalog.ts';

/** Builds the selected mission and its camera. The caller keeps this scope alive until outstanding loads settle. */
// spec: docs/specs/game/scenes/lobby.md#map-and-camera
export const loadLobbyWorld = async (
  canvas: HTMLCanvasElement,
  content: unknown,
  location: ReturnType<typeof lobbyLocation>,
  choices: LobbyChoices,
  scope: Disposer,
  signal: AbortSignal,
  pack?: LobbyPack
) => {
  const { map, spawn } = location;
  const environment = readMapEnvironment(content, map);
  if (environment instanceof Error) throw environment;
  const route = terrainRoute(environment);
  const [terrain, lightmap, selections] = await Promise.all([
    route === undefined
      ? undefined
      : loadTerrainData(
          route,
          pack === undefined
            ? undefined
            : async (devRoute) => {
                const path =
                  devRoute === '/terrain.wasm'
                    ? 'terrain.wasm'
                    : `data/missions${devRoute}`;
                const response = await fetchWorldAsset(
                  requireWorldAsset(pack.url, path),
                  signal
                );
                return new Uint8Array(await response.arrayBuffer());
              }
        ),
    pack === undefined
      ? devManifest().then((manifest) => manifest.lightmaps.includes(map))
      : pack.url(`data/terrains/${map}_light.webp`) !== undefined,
    pack === undefined
      ? loadTextureSelections()
      : readLobbyJson(
          requireWorldAsset(pack.url, 'ktx2-manifest.json'),
          signal
        ).then(parseTextureSelections)
  ]);
  if (terrain instanceof Error) throw terrain;
  signal.throwIfAborted();
  const renderer = await createRenderer(canvas);
  if (renderer instanceof Error) throw renderer;
  scope.add(() => {
    void renderer.dispose();
  });
  signal.throwIfAborted();
  const scene = new Scene();
  const camera = new PerspectiveCamera(
    38,
    1,
    0.1,
    environment.sky.visibleDistance
  );
  // This canvas's own renderer gets its own texture loader: one KTX2 transcoder bound to its device, freed with it.
  const textures = createWorldTextures({
    ...(pack === undefined
      ? {}
      : {
          /** A released lobby reads its bundle through `pack.url`, which `textures.assetUrl` tiers; no game-file index. */
          fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS)
        }),
    ktx: createKtxLoader(
      renderer,
      pack === undefined
        ? undefined
        : `${import.meta.env.BASE_URL.replace(/\/$/u, '')}/basis/`
    ),
    readQuality: readTextureQuality
  });
  scope.add(textures.dispose);
  const gpu = createGpuContentCache({ budgetBytes: DEFAULT_GPU_BUDGET_BYTES });
  scope.add(gpu.dispose);
  // A soft front light keeps the paint and visor readable when an authored spawn faces away from the mission sun.
  const portraitSun = {
    ...environment.sun,
    ambient: environment.sun.ambient.map((channel) =>
      Math.max(channel, 0.42)
    ) as [number, number, number],
    direction: [0.36, 0.7, -0.62] as const
  };
  const stack = createRenderStack(
    { camera, disposer: scope, renderer, scene },
    classic,
    { ...environment, sun: portraitSun }
  );
  if (stack instanceof Error) throw stack;
  const world = await loadMapWorld(stack, scope, {
    assetUrl: pack?.url,
    content,
    environment,
    fullTerrain: false,
    interiorHazeOnly: false,
    lightmap,
    /** Decodes the pack-selected image with this renderer's texture loader. */
    loadTexture: (url) => textures.loadTexture(url),
    map,
    previewLayers: 0,
    selections,
    terrainData: terrain,
    textures
  });
  if (world instanceof Error) throw world;
  signal.throwIfAborted();
  const { lighting, pipeline } = stack;
  // Generated material maps bind to the lobby's lit models at the quality read now; the view frees them with the scene.
  const mapView = textures.scene();

  scope.add(mapView.dispose);
  lighting.setMaterialMapBinder(mapView.materialMaps);
  const lineup = new Group();
  scene.background = world.environment.background;
  scene.add(
    lineup,
    ...lighting.objects,
    ...world.environment.objects,
    world.interiors.group,
    world.statics.group
  );
  if (world.terrain) scene.add(world.terrain.mesh);
  for (const root of [
    world.interiors.group,
    world.statics.group,
    world.terrain?.mesh
  ]) {
    if (root) lighting.register(root, { cast: true, receive: true });
  }
  scene.updateMatrixWorld(true);
  const horizon = fogColor(environment.sky.fogColor);
  pipeline.setSkyHost({
    classicSky: world.environment.tuning.sky,
    /** Updates the horizon tint when a graphics choice changes the sky. */
    fogTint: (tint) => {
      stack.fog.modern.setSkyTint(tint);
    },
    groundHeight: spawn[2],
    horizon: [horizon.r, horizon.g, horizon.b],
    map,
    missionSun: portraitSun,
    sky: {
      fogVolumes: environment.sky.fogVolumes,
      visibleDistance:
        environment.sky.visibleDistance * environment.sky.visibleDistanceMod
    }
  });
  scope.add(pipeline.reflections.attach(world.environment.reflections));
  scope.add(pipeline.liquids.attach({ surfaces: world.environment.liquids }));
  scope.add(stack.scaleWithView(world.environment.reflections.sky));
  const placement = environment.terrain;
  pipeline.setStaticWorld({
    horizon: [horizon.r, horizon.g, horizon.b],
    roots: [world.statics.group, world.interiors.group],
    ...(placement && terrain
      ? {
          terrain: {
            heights: terrain.heights,
            origin: placement.position,
            squareSize: placement.squareSize
          }
        }
      : {})
  });
  scope.add(() => {
    pipeline.setStaticWorld(undefined);
  });
  const heightAt =
    placement && terrain
      ? (x: number, y: number) =>
          terrainHeightAt(
            terrain.heights,
            placement.squareSize,
            placement.position,
            x,
            y
          )
      : undefined;
  const interior = createInteriorProbe(world.interiors.grounds, heightAt);
  const from = new Vector3();
  /** Feet meet the interior or terrain under each slot, including on the station's interior-only floor. */
  const floor = (x: number, y: number) =>
    interior(from.set(x, spawn[2] + 2, -y))?.height ??
    heightAt?.(x, y) ??
    spawn[2];
  const center = floor(spawn[0], spawn[1]);
  const graphics = createGraphicsSettings({
    device: readDeviceFacts(renderer as RendererFacts),
    target: {
      ...pipeline,
      setFog: stack.setFog,
      setViewDistance: stack.setViewDistance
    }
  });
  const limiter = createFrameLimiter();
  scope.add(graphics.attachFrameCap(limiter.set));
  const view = new Float64Array(WORLD_VIEW_CELLS);
  const time = new Float64Array(1);
  let actors: readonly LobbyActor[] = [];
  /** Frames the same spawn, expanding the shot only when needed to keep the full row on screen. */
  const resize = () => {
    if (signal.aborted) return;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setSize(
      Math.round(width * window.devicePixelRatio),
      Math.round(height * window.devicePixelRatio),
      false
    );
    camera.aspect = width / height;
    const distance = Math.max(
      4.6,
      (actors.length * 1.75 + 1) /
        (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect)
    );
    camera.position.set(
      spawn[0],
      Math.max(center + 1.7, floor(spawn[0], spawn[1] - distance) + 0.6),
      -spawn[1] + distance
    );
    camera.lookAt(spawn[0], center + 0.9, -spawn[1]);
    camera.updateProjectionMatrix();
    view[WORLD_CANVAS_HEIGHT] = canvas.height;
    view[WORLD_DETAIL_HEIGHT] = (800 * height) / width;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  scope.add(() => {
    observer.disconnect();
  });
  return {
    /** Places the completed ordered row. */
    arrange: (next: readonly LobbyActor[]) => {
      actors = next;
      lineup.clear();
      actors.forEach((actor, i) => {
        const x = spawn[0] + (i - (actors.length - 1) / 2) * 1.75;
        actor.holder.position.set(x, floor(x, spawn[1]), -spawn[1]);
        actor.holder.rotation.y = Math.PI;
        lineup.add(actor.holder);
      });
      resize();
    },
    /** Advances the imported idle clips, water and sky on presentation time. */
    draw: (ms: number) => {
      if (!limiter.shouldDraw(ms)) return;
      time[0] = ms / 1000;
      pipeline.skyFrame.seconds = ms / 1000;
      for (const actor of actors) actor.animate(time);
      world.update(camera, pipeline.skyFrame, view);
      stack.render();
    },
    graphics,
    /** Loads a member from the converted shapes. */
    load: (member: Parameters<typeof loadLobbyActor>[0], abort: AbortSignal) =>
      loadLobbyActor(member, choices, textures, lighting, gpu, abort, pack)
  };
};
