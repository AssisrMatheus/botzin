// The map's sky and water, assembled for the match (T-087; from the map's data since T-193). Dev only, like the other
// `match-*` loaders: the textures come from the local asset pack under `work/converted` through the dev server's
// `/__dev/environment/` route (INV-ORIGINALS-002), made by `tooling/asset-pack` from the mission's `.dml`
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

import type { TextureSelections } from './ktx-textures.ts';
import type { MapEnvironment } from './map-environment.ts';
import type { FogModel } from './world-fog.ts';

import { fetchDevText } from './dev-assets.ts';
import { applyPackColorSpace, selectedTexture } from './ktx-textures.ts';
import { skyManifestRoute } from './map-environment.ts';
import { createSky, realFogColor } from './sky.ts';
import { buildDepthMaps, emptySquareMask } from './water-depth.ts';
import { createWater } from './water.ts';

/** Where the dev server serves the environment textures. */
const ENVIRONMENT_ROUTE = '/__dev/environment';
/** Sky material list layout (`Sky::loadDml`, `sky.cc:1214`): six faces, the environment map, then cloud layers. */
const FACES_IN_LIST = 6;
const ENVIRONMENT_MAP_ENTRY = 1;
/** The sky box draws five faces while `renderBottomTexture` is off (`sky.cc:887`). */
const DRAWN_FACES = 5;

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

  return {
    // Material entries from the eighth on are cloud layers (`CloudMaterialOffset`, `sky.h:176`); world_1 has none.
    cloudLayers: files.length - FACES_IN_LIST - ENVIRONMENT_MAP_ENTRY,
    faces: files.slice(0, DRAWN_FACES)
  };
};

/** The route of one environment file by its file name. */
const routeOf = (file: string) =>
  `${ENVIRONMENT_ROUTE}/${file.split('/').pop() ?? file}`;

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
  environment: { sky: skyDesc, terrain, water: waterDesc },
  fog,
  heights,
  loadTexture,
  selections,
  sunDirection
}: {
  /**
   * The map's `Sky`, its first `WaterBlock` (absent on a map with none: no water is drawn) and terrain placement
   * (`map-environment.ts`).
   */
  readonly environment: Pick<MapEnvironment, 'sky' | 'terrain' | 'water'>;
  /** The one fog model (`world-fog.ts`), shared with the scene's `fogNode`. */
  readonly fog: FogModel;
  /** The terrain's raw heights (`TerrainData.heights`), which the water's depth maps read. */
  readonly heights: Uint16Array;
  readonly loadTexture: (url: string) => Promise<Texture>;
  readonly selections: TextureSelections;
  readonly sunDirection: readonly [number, number, number];
}) => {
  const manifestText = await fetchDevText(skyManifestRoute(skyDesc));

  if (manifestText instanceof Error) {
    return manifestText;
  }

  const manifest = parseSkyManifest(JSON.parse(manifestText));

  if (manifest instanceof Error) {
    return manifest;
  }

  const loaded = await Promise.all([
    ...manifest.faces.map((file) =>
      loadTexture(routeOf(selectedTexture(selections, file)))
    ),
    ...(waterDesc === undefined
      ? []
      : [
          loadTexture(
            routeOf(
              selectedTexture(selections, `${waterDesc.surfaceTexture}.webp`)
            )
          )
        ])
  ]);
  const faces = loaded.slice(0, DRAWN_FACES);
  const surface = loaded[DRAWN_FACES];
  const [first, second, third, fourth, fifth] = faces;

  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    fourth === undefined ||
    fifth === undefined ||
    (waterDesc !== undefined && surface === undefined)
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

  // The water composes in the encoded domain (see `water.ts`), so its texture is read raw.
  if (surface !== undefined) {
    surface.flipY = false;
    applyPackColorSpace(surface, NoColorSpace);
    surface.wrapS = RepeatWrapping;
    surface.wrapT = RepeatWrapping;
  }

  const sky = createSky({
    faces: [first, second, third, fourth, fifth],
    fog: skyDesc.fogColor,
    params: {
      fogVolumes: [skyDesc.fogVolume],
      visibleDistance: skyDesc.visibleDistance * skyDesc.visibleDistanceMod
    },
    textureSize: widthOf(first)
  });
  // A map with no `WaterBlock` (`deadcolony`) draws no water.
  const water =
    waterDesc === undefined || surface === undefined
      ? undefined
      : createWater({
          depthMaps: buildDepthMaps(
            heights,
            emptySquareMask(terrain.emptySquares),
            waterDesc,
            terrain.squareSize
          ),
          params: waterDesc,
          scene: { fog, sunDirection },
          surface
        });

  return {
    /** What the viewport clears to: the fog colour, rounded up to 8 bits (`Sky::renderObject`). */
    background: realFogColor(skyDesc.fogColor),
    cloudLayers: manifest.cloudLayers,
    /** Releases the geometry, materials and textures. */
    dispose: () => {
      sky.dispose();
      water?.dispose();

      for (const texture of surface === undefined
        ? faces
        : [...faces, surface]) {
        texture.dispose();
      }
    },
    /** Whether the camera is under the water (`EyeSubmerged`, T-184). */
    eyeSubmerged: () => water?.isEyeSubmerged() ?? false,
    /** Centres the sky on the camera, fogs it for the camera's height and advances the water's clock. */
    follow: (camera: Vector3Like, clockSeconds: number) => {
      sky.follow(camera);
      water?.update(clockSeconds);
      water?.setEye(camera.x, camera.y, camera.z);
    },
    objects: (water === undefined
      ? [sky.group]
      : [sky.group, water.mesh]) satisfies Object3D[],
    /** What the dev inspector moves: the sky's layers and ban colour, and the water's flow and wave height. */
    tuning: {
      sky: {
        banColor: sky.banColor,
        layers: sky.layers,
        state: sky.state
      },
      water:
        water === undefined
          ? undefined
          : {
              flow: water.flow,
              mesh: water.mesh,
              waveHeight: water.waveHeight
            }
    }
  };
};

/** A loaded environment: the success value of {@link loadEnvironment}. */
export type Environment = Exclude<
  Awaited<ReturnType<typeof loadEnvironment>>,
  Error
>;
