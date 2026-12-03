// The map's sky and water, assembled for the match (T-087; from the map's data since T-193). Dev only, like the other
// `match-*` loaders: the textures come from the local asset pack under `work/converted` through the dev server's
// `/__dev/environment/` route (spec: docs/specs/release/versions.md#static-release-staging), made by `tooling/asset-pack` from the mission's `.dml`
// (`sky_day.dml` on world_1, `sky_iceland.dml` on iceland) and its `WaterBlock` texture (`water2` on both); the depth
// maps are built here from the terrain's own heights, as the original builds them when the water first sees the terrain.
import {
  ClampToEdgeWrapping,
  NoColorSpace,
  type Object3D,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  type Vector3Like
} from 'three/webgpu';

import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';
import type { TextureSelections } from '../../engine/ktx-textures.ts';
import type { FogModel } from '../stack/world-fog.ts';
import type { MapEnvironment } from './map-environment.ts';

import { fetchDevText } from '../../engine/assets/dev-assets.ts';
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import {
  fetchWorldAsset,
  requireWorldAsset
} from '../../engine/assets/world-asset-url.ts';
import {
  applyPackColorSpace,
  selectedTexture
} from '../../engine/ktx-textures.ts';
import { liquidKindOf } from '../stack/features/liquids/liquid-params.ts';
import { skyCloudParams } from '../stack/sky-cloud-params.ts';
import { cloudLayerCount } from '../stack/sky-cloud-rules.ts';
import { createSky, realFogColor } from '../stack/sky.ts';
import { skyManifestRoute, skyPackPath } from './map-environment.ts';
import {
  buildDepthMaps,
  emptySquareMask,
  terrainHeightAt
} from './water-depth.ts';
import { frameFilter } from './water-liquid.ts';
import { fluidAcceptedBlocks } from './water-mask.ts';
import { createWater } from './water.ts';

/** The route of the environment textures (`dev-routes.mjs`). */
const ENVIRONMENT_ROUTE = 'environment';
/** Sky material list layout (`Sky::loadDml`, `sky.cc:1214`): six faces, the environment map, then cloud layers. */
const FACES_IN_LIST = 6;
const ENVIRONMENT_MAP_ENTRY = 1;
/** The sky box draws five faces while `renderBottomTexture` is off (`sky.cc:887`); the sixth is the bottom. */
const DRAWN_FACES = 5;
const BOTTOM_FACE = 5;
/**
 * The dev preview (`skyClouds.preview`): the layers a map without any is given, each from the sky's own `cloud1` entry, with
 * deadcolony's values (`deadcolony.mis:24-29`: `cloudHeightPer` .5 .2 .1, `cloudSpeed1-3` .011 .015 .004).
 */
const PREVIEW_LAYERS = [
  { heightPer: 0.5, speed: 0.011 },
  { heightPer: 0.2, speed: 0.015 },
  { heightPer: 0.1, speed: 0.004 }
] as const;

/** Indicates that the sky material list or a texture was unusable. */
export class EnvironmentError extends Error {
  readonly code = 'environment' as const;
  readonly name = 'EnvironmentError';
}

/** Reads the asset pack's `sky_day.json` or `sky_iceland.json` (the converted `.dml`): the texture file names in list order. */
export const parseSkyManifest = (value: unknown) => {
  const textures: unknown =
    typeof value === 'object' && value !== null && 'textures' in value
      ? value.textures
      : undefined;

  if (!Array.isArray(textures)) {
    return new EnvironmentError('the sky manifest has no textures list');
  }

  const files: string[] = [];

  for (const entry of textures as unknown[]) {
    const file: unknown =
      typeof entry === 'object' && entry !== null && 'file' in entry
        ? entry.file
        : undefined;

    if (typeof file !== 'string') {
      return new EnvironmentError('a sky manifest entry has no file name');
    }

    files.push(file);
  }

  if (files.length < FACES_IN_LIST + ENVIRONMENT_MAP_ENTRY) {
    return new EnvironmentError(
      `the sky material list has ${String(files.length)} entries, fewer than six faces and an environment map`
    );
  }

  const cloudLayers = cloudLayerCount(files.length);

  return {
    // Material entries from the eighth on are cloud layers (`CloudMaterialOffset`, `sky.h:176`); world_1 has none.
    cloudLayers,
    // The cloud textures of those entries, and the sixth face (`renderBottomTexture`), by file name.
    clouds: files.slice(
      FACES_IN_LIST + ENVIRONMENT_MAP_ENTRY,
      FACES_IN_LIST + ENVIRONMENT_MAP_ENTRY + cloudLayers
    ),
    faces: files.slice(0, DRAWN_FACES),
    sixth: files[BOTTOM_FACE] ?? ''
  };
};

/** The route of one environment file by its file name. */
const routeOf = (file: string) =>
  gameFileUrl(`${ENVIRONMENT_ROUTE}/${file.split('/').pop() ?? file}`);

/** The width of a loaded image, or the fallback the stock code uses when it is unknown (`sky.cc:1198`: 512). */
const widthOf = (texture: Texture) => {
  const image: unknown = texture.image;

  return typeof image === 'object' &&
    image !== null &&
    'width' in image &&
    typeof image.width === 'number'
    ? image.width
    : 512;
};

/** Loads the sky and water of the map; resolves to the failure that stopped it. */
export const loadEnvironment = async ({
  assetUrl,
  environment: { sky: skyDesc, terrain, waters: waterDescs },
  fog,
  heights,
  loadTexture,
  previewLayers: requestedPreviewLayers,
  selections,
  sunDirection
}: {
  readonly assetUrl?: undefined | WorldAssetUrl;
  /**
   * The map's `Sky`, every `WaterBlock` in file order (none on a map without: no water is drawn) and terrain placement
   * (`map-environment.ts`).
   */
  readonly environment: Pick<MapEnvironment, 'sky' | 'terrain' | 'waters'>;
  /** The one fog model (`world-fog.ts`), shared with the scene's `fogNode`. */
  readonly fog: FogModel;
  /** The terrain's raw heights (`TerrainData.heights`), which the water's depth maps read. */
  readonly heights: Uint16Array | undefined;
  readonly loadTexture: (url: string) => Promise<Texture>;
  /**
   * Cloud layers to load before the lever registry installs (the `skyClouds.preview` lever of a debug page, which the
   * page read; 0 for none). The registry installs after the match is built, so the count is needed here.
   */
  readonly previewLayers: number;
  readonly selections: TextureSelections;
  readonly sunDirection: readonly [number, number, number];
}) => {
  if (waterDescs.length > 0 && (terrain === undefined || heights === undefined))
    return new EnvironmentError('water requires a terrain height field');

  const manifestText =
    assetUrl === undefined
      ? await fetchDevText(skyManifestRoute(skyDesc))
      : await (
          await fetchWorldAsset(
            requireWorldAsset(assetUrl, skyPackPath(skyDesc))
          )
        ).text();

  if (manifestText instanceof Error) {
    return manifestText;
  }

  const manifest = parseSkyManifest(JSON.parse(manifestText));

  if (manifest instanceof Error) {
    return manifest;
  }

  // Every texture the blocks name, once each: the surface, the shore (depth-map path only: the single-texture path does not
  // draw it) and the specular mask when there is one.
  const texturePaths = [
    ...new Set(
      waterDescs.flatMap((desc) => [
        desc.surfaceTexture,
        ...(desc.useDepthMap ? [desc.shoreTexture] : []),
        ...(desc.specularMaskTexture === '' ? [] : [desc.specularMaskTexture])
      ])
    )
  ];
  // The extra sky textures (T-231): the sixth face with `renderBottomTexture`, then each cloud layer's texture (the `.dml`'s,
  // or the dev preview's `cloud1` where the `.dml` has none). A map without them loads none, as before.
  const previewLayers =
    manifest.cloudLayers === 0 && manifest.sixth !== ''
      ? Math.min(
          Math.max(skyCloudParams.preview, requestedPreviewLayers),
          PREVIEW_LAYERS.length
        )
      : 0;
  const extraFiles = [
    ...(skyDesc.renderBottomTexture ? [manifest.sixth] : []),
    ...(previewLayers > 0 ? [manifest.sixth] : manifest.clouds)
  ];
  /** Resolves a selected image through the current pack. */
  const textureUrl = (file: string) =>
    assetUrl === undefined ? routeOf(file) : requireWorldAsset(assetUrl, file);
  const loaded = await Promise.all([
    ...manifest.faces.map((file) =>
      loadTexture(textureUrl(selectedTexture(selections, file)))
    ),
    ...texturePaths.map((path) =>
      loadTexture(textureUrl(selectedTexture(selections, `${path}.webp`)))
    ),
    ...extraFiles.map((file) =>
      loadTexture(textureUrl(selectedTexture(selections, file)))
    )
  ]);
  const faces = loaded.slice(0, DRAWN_FACES);
  const waterTextures = new Map<string, Texture>();
  let waterTexturesLoaded = true;

  for (const [index, path] of texturePaths.entries()) {
    const texture = loaded[DRAWN_FACES + index];

    if (texture === undefined) {
      waterTexturesLoaded = false;
    } else {
      waterTextures.set(path, texture);
    }
  }

  const extras = loaded.slice(DRAWN_FACES + texturePaths.length);
  const bottom = skyDesc.renderBottomTexture ? extras[0] : undefined;
  const cloudTextures = extras.slice(skyDesc.renderBottomTexture ? 1 : 0);
  const [first, second, third, fourth, fifth] = faces;

  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    fourth === undefined ||
    fifth === undefined ||
    !waterTexturesLoaded ||
    (skyDesc.renderBottomTexture && bottom === undefined)
  ) {
    return new EnvironmentError('a sky or water texture did not load');
  }

  // GL rows run top to bottom, so `v` 0 is the image's top row: no flip. The sky clamps (`setClamp(true)`).
  for (const face of faces) {
    face.flipY = false;
    applyPackColorSpace(face, SRGBColorSpace);
    face.wrapS = ClampToEdgeWrapping;
    face.wrapT = ClampToEdgeWrapping;
  }

  // The sixth face clamps like the others; the cloud layers repeat (`Sky::loadDml` `setClamp(false)`, `sky.cc:1244`) and carry alpha.
  for (const texture of [...(bottom === undefined ? [] : [bottom])]) {
    texture.flipY = false;
    applyPackColorSpace(texture, SRGBColorSpace);
    texture.wrapS = ClampToEdgeWrapping;
    texture.wrapT = ClampToEdgeWrapping;
  }

  for (const texture of cloudTextures) {
    texture.flipY = false;
    applyPackColorSpace(texture, SRGBColorSpace);
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
  }

  // The water composes in the encoded domain (see `water.ts`), so its textures are read raw.
  for (const texture of waterTextures.values()) {
    texture.flipY = false;
    applyPackColorSpace(texture, NoColorSpace);
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
  }

  const cloudLayerList =
    previewLayers > 0
      ? PREVIEW_LAYERS.slice(0, previewLayers).flatMap((layer) =>
          cloudTextures[0] === undefined
            ? []
            : [{ ...layer, texture: cloudTextures[0] }]
        )
      : cloudTextures.map((texture, index) => ({
          heightPer: skyDesc.cloudHeightPer[index] ?? 0,
          speed: skyDesc.cloudSpeed[index] ?? 0,
          texture
        }));
  const sky = createSky({
    ...(bottom === undefined ? {} : { bottom }),
    ...(cloudLayerList.length === 0
      ? {}
      : { clouds: { layers: cloudLayerList, wind: skyDesc.wind } }),
    faces: [first, second, third, fourth, fifth],
    fog: skyDesc.fogColor,
    noRenderBans: skyDesc.noRenderBans,
    params: {
      fogVolumes: skyDesc.fogVolumes,
      visibleDistance: skyDesc.visibleDistance * skyDesc.visibleDistanceMod
    },
    textureSize: widthOf(first)
  });
  // A map with no `WaterBlock` (`deadcolony`) draws no water; every other block gets its own mesh, material and bounds.
  const waters: ReturnType<typeof createWater>[] = [];
  // The terrain under the water, for the Modern liquids' metric depth texture (T-461; built only when a level asks).
  const empty =
    terrain === undefined ? undefined : emptySquareMask(terrain.emptySquares);

  for (const desc of waterDescs) {
    if (terrain === undefined || heights === undefined || empty === undefined)
      break;

    /** The terrain height at a fluid-space point. */
    const bedHeight = (x: number, y: number) =>
      terrainHeightAt(heights, empty, x, y, terrain.squareSize);
    const surface = waterTextures.get(desc.surfaceTexture);

    if (surface === undefined) {
      // Unreachable: the surface path is among `texturePaths`, which all loaded.
      continue;
    }

    waters.push(
      createWater({
        bedHeight,
        // Only the blocks the original's accept mask keeps (`water-mask.ts`).
        blocks: fluidAcceptedBlocks(heights, desc, terrain.squareSize),
        // The single-texture path (`UseDepthMask 0`) builds no depth maps.
        depthMaps: desc.useDepthMap
          ? buildDepthMaps(heights, empty, desc, terrain.squareSize)
          : undefined,
        // T-461: water, acid (metalworld_2's green block) or lava, for the Modern liquids.
        kind: liquidKindOf(desc.liquidType, desc.surfaceTexture),
        params: desc,
        reach: skyDesc.visibleDistance * skyDesc.visibleDistanceMod,
        scene: { fog, sunDirection },
        shore: desc.useDepthMap
          ? waterTextures.get(desc.shoreTexture)
          : undefined,
        specularMask:
          desc.specularMaskTexture === ''
            ? undefined
            : waterTextures.get(desc.specularMaskTexture),
        squareSize: terrain.squareSize,
        surface
      })
    );
  }

  return {
    /** What the viewport clears to: the fog colour, rounded up to 8 bits (`Sky::renderObject`). */
    background: realFogColor(skyDesc.fogColor),
    cloudLayers: cloudLayerList.length,
    /** Releases the geometry, materials and textures. */
    dispose: () => {
      sky.dispose();

      for (const water of waters) {
        water.dispose();
      }

      for (const texture of faces) {
        texture.dispose();
      }

      // The cloud previews share one texture; disposing a texture twice is harmless.
      for (const texture of [
        ...(bottom === undefined ? [] : [bottom]),
        ...cloudTextures
      ]) {
        texture.dispose();
      }

      for (const texture of waterTextures.values()) {
        texture.dispose();
      }
    },
    /** The camera filter of the liquid the eye is in (`EyeSubmerged`, T-184; `GameRenderFilters` `bin:0x4841d0`, T-246: `water-liquid.ts`). */
    eyeFilter: () => frameFilter(waters),
    /** Centres the sky on the camera, fogs it for the camera's height and advances every block's clock. */
    follow: (camera: Vector3Like, clock: { readonly seconds: number }) => {
      sky.follow(camera, clock);

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
      for (let index = 0; index < waters.length; index += 1) {
        const water = waters[index];

        water?.update(clock);
        water?.setEye(camera);
      }
    },
    /** The Modern liquid hook of every block (T-461). */
    liquids: waters.map((water) => water.liquid),
    objects: [
      sky.group,
      ...waters.map((water) => water.mesh)
    ] satisfies Object3D[],
    /** What the reflection feature attaches (T-459): the sky its cube renders, and every block's reflection hook. */
    reflections: {
      sky: [sky.group] satisfies Object3D[],
      surfaces: waters.map((water) => water.reflection)
    },
    /** What the dev inspector moves: the sky's layers and ban colour, and each block's flow, wave height and opacity. */
    tuning: {
      sky: {
        banColor: sky.banColor,
        layers: sky.layers,
        state: sky.state
      },
      waters: waters.map((water) => ({
        flow: water.flow,
        mesh: water.mesh,
        opacity: water.opacity,
        singlePass: !water.depthMapPasses,
        waveHeight: water.waveHeight
      }))
    }
  };
};

/** A loaded environment: the success value of {@link loadEnvironment}. */
export type Environment = Exclude<
  Awaited<ReturnType<typeof loadEnvironment>>,
  Error
>;
