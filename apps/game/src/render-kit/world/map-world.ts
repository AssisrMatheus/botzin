// A map's world, built from the kit: the terrain with its baked light and detail pass, the sky and the water, the
// statics and the interiors, lit and fogged by a render stack. The match and any other scene that shows a map build it
// the same way, so the same preset and camera draw the same frame (render-kit.md, "Same preset, same pixels").

import type { TerrainData } from '@botzin/terrain/terrain-wasm';
import type { Node, PerspectiveCamera, Texture } from 'three/webgpu';

import { createLogger } from '@botzin/log/logger';
import { createTerrainMesh } from '@botzin/terrain-view/terrain-factory';

import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';
import type { Disposer } from '../../engine/disposer.ts';
import type { TextureSelections } from '../../engine/ktx-textures.ts';
import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type { RenderStack } from '../stack/render-stack.ts';
import type { MapEnvironment, MapTerrain } from './map-environment.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { requireWorldAsset } from '../../engine/assets/world-asset-url.ts';
import { selectedTexture } from '../../engine/ktx-textures.ts';
import { disposeShapeResources } from '../shapes/shape-template.ts';
import { DETAIL_VIEWPORT_WIDTH } from '../shapes/static-detail.ts';
import {
  createInteriorProbe,
  terrainHeightAt
} from '../stack/interior-ambient.ts';
import { neutralLightmap } from '../stack/scene-lighting.ts';
import { loadEnvironment } from './environment.ts';
import { terrainHeightRange } from './interior-fog.ts';
import { loadInteriors } from './interior-view.ts';
import { packTextureUrl, terrainMaterialPath } from './map-environment.ts';
import { loadStatics } from './static-view.ts';
import { WORLD_CANVAS_HEIGHT } from './world-view-cells.ts';

const log = createLogger().scope('map-world');

/** A map's world: the parts a scene adds to its three.js scene and reads. Its resources die with the given disposer. */
export type MapWorld = Readonly<{
  /** The sky, the water, the background colour and their tuning. */
  environment: Exclude<Awaited<ReturnType<typeof loadEnvironment>>, Error>;
  /** The map's interiors (T-264). */
  interiors: Exclude<Awaited<ReturnType<typeof loadInteriors>>, Error>;
  /** The map's statics (T-064). */
  statics: Exclude<Awaited<ReturnType<typeof loadStatics>>, Error>;
  /** The terrain block, when the mission places one. */
  terrain: Awaited<ReturnType<typeof createTerrainMesh>> | undefined;
  /**
   * The world's per-frame work for a camera: the terrain's triangles at the original's chunk level of detail (T-112), the
   * statics' detail levels (T-108) and the sky and water around the eye at the water clock. `view` holds the
   * `WORLD_*` cells (`world-view-cells.ts`), so no double is passed to the call (T-330). Allocates nothing.
   */
  update: (
    camera: PerspectiveCamera,
    clock: { readonly seconds: number },
    view: Float64Array
  ) => void;
}>;

/** What a map's world is built from: the map's content and environment, its terrain data and the texture sources. */
export type MapWorldInputs = {
  /** The private bundle lookup for a released world. */
  readonly assetUrl?: undefined | WorldAssetUrl;
  /** The map's content (`content.json`), which places the statics and the interiors. */
  readonly content: unknown;
  /** The map's sky, sun, water and terrain placement (`readMapEnvironment`). */
  readonly environment: MapEnvironment;
  /** Dev only (T-112): the full-resolution terrain mesh with the per-fragment detail weight, for A/B captures. */
  readonly fullTerrain: boolean;
  /** Debug only (T-287 readout): draw interiors black under the haze. */
  readonly interiorHazeOnly: boolean;
  /** Whether the pack holds a baked terrain light for this map (the dev manifest's `lightmaps`). */
  readonly lightmap: boolean;
  /** Loads a selected texture through the renderer's texture loader (`WorldTextures.loadTexture`), top row first. */
  readonly loadTexture: (url: string) => Promise<Texture>;
  /** The map's id (`world_1`). */
  readonly map: string;
  /** Cloud layers the environment loads before the lever registry installs (a debug page's lever value; 0 for none). */
  readonly previewLayers: number;
  /** The pack's explicit texture choices. */
  readonly selections: TextureSelections;
  /** The projected shadows' receiver node the terrain and the interiors multiply in (T-216, T-324). */
  readonly shadowReceiver?: Node<'vec3'>;
  /** The map's terrain heights, alpha maps and material names. */
  readonly terrainData: TerrainData | undefined;
  /** The renderer's texture loader the shapes, interiors and lobby-pack lookups resolve and decode through. */
  readonly textures: WorldTextures;
};

/** Thrown into a `MapWorld` load when a part of the world could not be built. */
export class MapWorldError extends Error {
  override name = 'MapWorldError';
}

/** Turns a rejection into an error value. */
const asError = (error: unknown) =>
  error instanceof Error ? error : new MapWorldError(String(error));

/** Loads the terrain mesh and its material layers when the mission owns a terrain block. */
const loadMapTerrain = async (
  { fog, lighting }: Pick<RenderStack, 'fog' | 'lighting'>,
  disposer: Disposer,
  inputs: MapWorldInputs,
  placement: MapTerrain,
  terrainData: TerrainData
) => {
  const { loadTexture, map, selections } = inputs;
  const assetUrl =
    inputs.assetUrl === undefined
      ? undefined
      : inputs.textures.assetUrl(inputs.assetUrl);
  const terrainTextures = new Map<string, Texture>();

  disposer.add(() => {
    for (const texture of terrainTextures.values()) {
      texture.dispose();
    }
  });

  /** Maps a terrain material of the `.ter` header to the chosen local asset, in the pack directory the header names. */
  const terrainTextureUrl = (material: string) => {
    const path = selectedTexture(selections, terrainMaterialPath(material));
    return assetUrl === undefined
      ? packTextureUrl(path)
      : requireWorldAsset(assetUrl, path);
  };
  const terrain = await createTerrainMesh({
    data: inputs.fullTerrain
      ? { ...terrainData, createLod: undefined }
      : terrainData,
    /** Loads and retains each selected layer for the lighting graph. */
    loadTexture: async (url) => {
      const texture = await loadTexture(url);

      terrainTextures.set(url, texture);

      return texture;
    },
    position: placement.position,
    squareSize: placement.squareSize,
    /** Selects the terrain texture chosen by the pack. */
    textureUrl: terrainTextureUrl
  }).catch(asError);

  if (terrain instanceof Error) return terrain;
  disposer.add(terrain.dispose);

  // The map's baked terrain light (T-093 world_1, T-195 iceland). A map the pack has none for draws the neutral lumel.
  const terrainLightmap = inputs.lightmap
    ? await inputs.textures
        // The lighting reads the lumels back on the CPU (`readLumels`): the Classic raw RGBA KTX2, never a tier.
        .loadData(
          inputs.assetUrl === undefined
            ? gameFileUrl(`textures/${map}_light.webp`)
            : requireWorldAsset(
                inputs.textures.dataAssetUrl(inputs.assetUrl),
                `data/terrains/${map}_light.webp`
              )
        )
        .catch(asError)
    : neutralLightmap();

  if (terrainLightmap instanceof Error) return terrainLightmap;
  disposer.add(() => {
    terrainLightmap.dispose();
  });
  if (!inputs.lightmap) {
    log.warn('no baked terrain light for the map; drawing it unlit', { map });
  }

  const layers = terrainData.materials.map((name) =>
    terrainTextures.get(terrainTextureUrl(name))
  );

  if (layers.some((layer) => layer === undefined))
    return new MapWorldError('a terrain texture is missing');

  // `TerrainBlock.detailTexture` (`~/data/terrains/detail1` on world_1, `lavadetail` on world_4), from the map's content
  // (T-224); the engine loads the `.jpg` (T-099). A mission that sets none (`swamp.mis`) has no detail texture and no
  // detail pass (`placement.detailTexture`, `map-environment.ts`).
  const detailPath = placement.detailTexture;
  const detailTexture =
    detailPath === undefined
      ? undefined
      : await loadTexture(terrainTextureUrl(detailPath)).catch(asError);

  if (detailTexture instanceof Error) return detailTexture;
  disposer.add(() => {
    detailTexture?.dispose();
  });
  lighting.applyTerrainLightmap(
    terrain.mesh,
    terrainLightmap,
    terrainData.alphaMaps,
    layers as Texture[],
    detailTexture === undefined
      ? undefined
      : {
          fog,
          perVertex: terrain.lod !== undefined,
          squareSize: placement.squareSize,
          texture: detailTexture
        },
    inputs.shadowReceiver
  );

  return terrain;
};

/**
 * Builds a map's world with a render stack's lighting and fog. Everything it loads is registered with `disposer`, so the
 * scene's teardown frees it; on an error, what was built so far is freed by the same disposer.
 */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const loadMapWorld = async (
  stack: Pick<RenderStack, 'fog' | 'geometryDetail' | 'lighting'>,
  disposer: Disposer,
  inputs: MapWorldInputs
): Promise<Error | MapWorld> => {
  const { environment: mapEnvironment, terrainData } = inputs;
  const { fog, geometryDetail, lighting } = stack;
  const { assetUrl, loadTexture, map, selections, textures } = inputs;
  const placement = mapEnvironment.terrain;

  if ((placement === undefined) !== (terrainData === undefined))
    return new MapWorldError(
      'terrain placement and height field must be supplied together'
    );

  const terrain =
    placement === undefined || terrainData === undefined
      ? undefined
      : await loadMapTerrain(stack, disposer, inputs, placement, terrainData);
  if (terrain instanceof Error) return terrain;

  // The sky and the river (T-087): TSL node materials, textures from the local asset pack.
  const environment = await loadEnvironment({
    // A lobby pack's sky and water files resolve to the texture quality's tiers (`world-textures.ts`).
    assetUrl: assetUrl === undefined ? undefined : textures.assetUrl(assetUrl),
    environment: mapEnvironment,
    fog,
    heights: terrainData?.heights,
    loadTexture,
    previewLayers: inputs.previewLayers,
    selections,
    sunDirection: lighting.sunDirection
  }).catch(asError);

  if (environment instanceof Error) return environment;
  disposer.add(() => {
    environment.dispose();
  });

  const statics = await loadStatics(
    inputs.content,
    map,
    textures,
    lighting,
    fog.hazeAt,
    assetUrl
  ).catch(asError);

  if (statics instanceof Error) return statics;
  disposer.add(() => {
    disposeShapeResources(statics.group);
  });

  // The map's interiors (T-264: the `.glb` of each `.dif`, placed as the mission places it).
  const interiors = await loadInteriors(
    inputs.content,
    map,
    textures,
    lighting,
    // Stock SceneGraph::buildFogTexture (sceneGraph.cc:216–285) fills its height table only with a terrain block.
    terrainData === undefined
      ? undefined
      : {
          hazeOnly: inputs.interiorHazeOnly,
          model: fog,
          terrain: terrainHeightRange(terrainData.heights)
        },
    inputs.shadowReceiver,
    assetUrl
  ).catch(asError);

  if (interiors instanceof Error) return interiors;
  disposer.add(() => {
    interiors.dispose();
  });

  /** The terrain's height under a Torque `(x, y)`. */
  const heightAt =
    terrainData === undefined || placement === undefined
      ? undefined
      : (x: number, y: number) =>
          terrainHeightAt(
            terrainData.heights,
            placement.squareSize,
            placement.position,
            x,
            y
          );

  // A shape standing on an interior takes the interior's vertex light, not the terrain's (T-288, `interior-ambient.ts`).
  // The ambient ray of an `Actor` also tests the terrain height (`getLightingAmbientColor`, mask 0xc, T-284).
  lighting.setTerrainHeight(heightAt);
  if (interiors.grounds.length > 0) {
    lighting.setInteriorProbe(createInteriorProbe(interiors.grounds, heightAt));
  }

  return {
    environment,
    interiors,
    statics,
    terrain,
    /** The terrain's level of detail, the statics' levels, the sky and water around the eye. */
    update: (camera, clock, view) => {
      // A camera that did not move leaves the terrain's triangles. The scale is `dglProjectRadius(1, 1)` of the scene
      // pass: its height over `2 tan(fov / 2)`.
      terrain?.lod?.update(
        camera.position,
        ((view[WORLD_CANVAS_HEIGHT] ?? 0) /
          (2 * Math.tan((camera.fov * Math.PI) / 360))) *
          geometryDetail.scale
      );
      statics.update(camera, DETAIL_VIEWPORT_WIDTH, view, geometryDetail);
      environment.follow(camera.position, clock);
    }
  };
};
