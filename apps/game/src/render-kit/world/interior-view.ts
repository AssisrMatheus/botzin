// Rendering of mission `InteriorInstance`s (T-264). The model is the `.glb` that `dif-to-gltf` (T-012) makes of the
// original's `.dif`: one primitive per material with its texture embedded, named by the DIF's material. The placement is a
// `TSStatic`'s: an interior is a `SceneObject` placed by position, rotation and scale (`InteriorInstance::onAdd` takes the
// transform and scale the mission writes, `bin:0x58be60`; the simulation collides with the same placement, T-228).
//
// The interior's light (T-270): the original lights an interior from the lightmaps its `.ml` cache holds, one set per placed
// instance (`interior-materials.ts`, `docs/research/world-lighting.md`). An instance with an atlas
// (`/__dev/textures/<map>_interior<k>_lm.webp`, `asset-pack interior-lighting`; `k` is the mission's `InteriorInstance`
// order) draws base times lightmap; one without draws with the shape lighting of the scene's sun and ambient
// (`convertNodeMaterials`, kind `static`, the T-264 look). Either way it fogs per fragment like the terrain, not per object.

import {
  Group,
  type Material,
  Mesh,
  type Node,
  type Object3D,
  Quaternion,
  type Texture,
  Vector3
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';
import type { FogModel } from '../stack/world-fog.ts';

import {
  isKtx2TextureUrl,
  type WorldTextures
} from '../../engine/textures/world-textures.ts';

/** One mission `InteriorInstance` as the content pack holds it (`tooling/content-import` `interiors`, schema v8). */
export type InteriorEntry = {
  /** The `.dif` below `data/interiors/`, as the content writes it (`buildings/platform/platform.dif`). */
  readonly interior: string;
  readonly name: string | undefined;
  readonly position: readonly number[];
  readonly rotation: readonly number[];
  readonly scale: readonly number[];
};

import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';
import type { InteriorGround } from '../stack/interior-ambient.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { requireWorldAsset } from '../../engine/assets/world-asset-url.ts';
import { convertNodeMaterials } from '../shapes/node-materials.ts';
import { disposeShapeResources } from '../shapes/shape-template.ts';
import {
  convertLightmappedMaterials,
  prepareLightmapAtlas
} from './interior-materials.ts';
import { placeStatic } from './static-view.ts';

/** What the interiors' fog pass reads beside the scene's fog model: the terrain's height range (`mHeightOffset`, `mInvHeightRange`). */
export type InteriorFogInputs = {
  /** Debug only (T-287 readout): draw the interior black under the haze. */
  readonly hazeOnly?: boolean;
  readonly model: FogModel;
  readonly terrain: {
    readonly heightOffset: number;
    readonly heightRange: number;
  };
};

/** Indicates that the interior placement data is invalid, or its model did not load. */
class MatchInteriorsError extends Error {
  readonly name = 'MatchInteriorsError';
}

/** An interior's key: folders and a file of word characters and a `.dif`, so the dev route cannot leave its directory. */
const INTERIOR_FILE = /^\w+(?:\/\w+)*\.dif$/i;

/** Reads a finite vector of the expected length from content. */
const vector = (value: unknown, length: number) => {
  if (!Array.isArray(value) || value.length !== length) {
    return undefined;
  }
  const result: number[] = [];

  for (const item of value as unknown[]) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return undefined;
    }

    result.push(item);
  }

  return result;
};

/** The URL of an interior's converted model. */
export const interiorModelUrl = (interior: string) =>
  gameFileUrl(`interiors/${interior.replace(/\.dif$/i, '.glb')}`);

/** Reads a map's interior entries from the content: none for a map without any, or reports malformed content. */
export const readInteriorEntries = (content: unknown, mapId: string) => {
  const maps =
    typeof content === 'object' && content !== null && 'maps' in content
      ? content.maps
      : undefined;
  const map: unknown =
    typeof maps === 'object' && maps !== null
      ? Reflect.get(maps, mapId)
      : undefined;
  const list: unknown =
    typeof map === 'object' && map !== null
      ? Reflect.get(map, 'interiors')
      : undefined;

  if (list === undefined) {
    return [] as InteriorEntry[];
  }

  if (!Array.isArray(list)) {
    return new MatchInteriorsError('interiors is not a list');
  }

  const entries: InteriorEntry[] = [];

  for (const raw of list as unknown[]) {
    if (typeof raw !== 'object' || raw === null) {
      return new MatchInteriorsError('invalid interior');
    }

    const interior: unknown = Reflect.get(raw, 'interior');
    const position = vector(Reflect.get(raw, 'position'), 3);
    const rotation = vector(Reflect.get(raw, 'rotation'), 4);
    const scale = vector(Reflect.get(raw, 'scale'), 3);

    if (typeof interior !== 'string' || !INTERIOR_FILE.test(interior)) {
      return new MatchInteriorsError('invalid interior file');
    }

    if (!position || !rotation || !scale) {
      return new MatchInteriorsError('invalid interior transform');
    }

    const name: unknown = Reflect.get(raw, 'name');

    entries.push({
      interior,
      name: typeof name === 'string' ? name : undefined,
      position,
      rotation,
      scale
    });
  }

  return entries;
};

/**
 * Builds the scene objects of a map's interiors from entries and their models: one holder per `InteriorInstance`, in file
 * order, each with a clone of its model (geometry, materials and textures are shared, so `dispose` frees the models once).
 * The holder's transform is the static's (`placeStatic`) and the model takes the half turn the converted shapes need, as
 * the statics' do: `dif-to-gltf` maps Torque to glTF axes as `dts-to-gltf` does (`convert.rs`, `to_y_up`).
 * Nothing is allocated after this returns.
 */
export const createMatchInteriors = (
  entries: readonly InteriorEntry[],
  models: ReadonlyMap<string, Object3D>,
  light?: {
    /** One lightmap atlas per entry, in entry order; `undefined` for an instance the pack holds none for. */
    readonly atlases: readonly (Texture | undefined)[];
    /**
     * One vertex-colour list per entry (`asset-pack interior-lighting`, `<map>_interior<k>_vc.bin`: three bytes per winding
     * entry of detail level 0), `undefined` for an instance the pack holds none for. A shape standing on the interior takes
     * its ambient colour from it (`interior-ambient.ts`, T-288).
     */
    readonly colors?: readonly (Uint8Array | undefined)[];
    readonly fog?: InteriorFogInputs;
    readonly lighting: SceneLighting;
    /** The projected shadows' receiver node, multiplied into each lightmapped interior's lit colour (T-324). */
    readonly shadow?: Node<'vec3'>;
  }
) => {
  const group = new Group();

  group.name = 'interiors';

  const holders: Group[] = [];
  /** The materials made for the instances (the model's own are shared and freed with it). */
  const instanceMaterials: Material[] = [];
  /** The instances a shape can stand on: their meshes and vertex colours, for the ambient-colour probe (T-288). */
  const grounds: InteriorGround[] = [];
  const axis = new Vector3();

  for (const [index, entry] of entries.entries()) {
    const model = models.get(entry.interior);

    if (!model) {
      return new MatchInteriorsError(`missing model for ${entry.interior}`);
    }

    const placement = placeStatic({ ...entry, shape: entry.interior });
    const holder = new Group();

    holder.name = entry.name ?? '';
    holder.userData = { interior: entry.interior };
    holder.position.set(...placement.position);
    axis.set(...placement.axis);

    if (axis.lengthSq() > 0) {
      holder.quaternion.copy(
        new Quaternion().setFromAxisAngle(axis.normalize(), placement.angle)
      );
    }

    holder.scale.set(...placement.scale);

    const clone = model.clone();

    const atlas = light?.atlases[index];

    if (light && atlas) {
      instanceMaterials.push(
        ...convertLightmappedMaterials(
          clone,
          atlas,
          light.fog,
          light.shadow,
          light.lighting
        )
      );
    } else if (light) {
      instanceMaterials.push(...convertNodeMaterials(clone, light.lighting));
    }

    const colors = light?.colors?.[index];

    if (colors) {
      const meshes: Mesh[] = [];

      clone.traverse((object) => {
        if (object instanceof Mesh) meshes.push(object as Mesh);
      });
      grounds.push({ colors, meshes });
    }

    clone.rotation.y = Math.PI;
    holder.add(clone);
    group.add(holder);
    holders.push(holder);
  }

  /** The interiors as the scene built them, for the placement test and the debug seam. */
  const describe = () =>
    holders.map((holder) => ({
      interior: String(holder.userData.interior),
      name: holder.name,
      position: holder.position.toArray(),
      quaternion: holder.quaternion.toArray(),
      scale: holder.scale.toArray()
    }));

  /** Removes the holders and frees the models' geometry, materials and textures; the group is empty afterwards. */
  const dispose = () => {
    group.removeFromParent();
    group.clear();
    holders.length = 0;

    for (const material of instanceMaterials) {
      material.dispose();
    }

    instanceMaterials.length = 0;

    for (const atlas of light?.atlases ?? []) {
      atlas?.dispose();
    }

    for (const model of models.values()) {
      disposeShapeResources(model);
    }
  };

  return { describe, dispose, grounds, group };
};

/** Loads the map's interior models, once per file, and builds its interiors; none for a map without any. */
export const loadInteriors = async (
  content: unknown,
  mapId: string,
  textures: WorldTextures,
  lighting: SceneLighting,
  fog?: InteriorFogInputs,
  shadow?: Node<'vec3'>,
  assetUrl?: WorldAssetUrl
) => {
  const entries = readInteriorEntries(content, mapId);

  if (entries instanceof Error) {
    return entries;
  }

  const packUrl =
    assetUrl === undefined ? undefined : textures.assetUrl(assetUrl);
  const models = new Map<string, Object3D>();

  for (const file of new Set(entries.map((entry) => entry.interior))) {
    const gltf = await textures.loadGltf(
      packUrl === undefined
        ? interiorModelUrl(file)
        : requireWorldAsset(
            packUrl,
            `data/interiors/${file.replace(/\.dif$/iu, '.glb')}`
          )
    );

    models.set(file, gltf.scene);
  }

  // One atlas per instance (T-270); the pack holds them for the maps whose `.ml` cache it decoded, and a map without
  // one leaves that instance on the scene's sun and ambient. Never a placeholder texture.
  /** Optional baked inputs fall back to the scene lighting when unstaged. */
  const lightingUrl = (file: string) =>
    assetUrl === undefined
      ? gameFileUrl(`textures/${file}`)
      : assetUrl(`data/terrains/${file}`);
  const dataUrl =
    assetUrl === undefined ? undefined : textures.dataAssetUrl(assetUrl);
  const atlases: (Texture | undefined)[] = [];

  await textures.prepare();
  for (const index of entries.keys()) {
    const file = `${mapId}_interior${String(index)}_lm.webp`;
    // The atlas is read only from its Classic raw KTX2 (`loadData`). An instance the pack holds no KTX2 atlas for keeps
    // the scene lighting; a KTX2 atlas that fails to load or holds the wrong pixels is the scene's error.
    const url =
      dataUrl === undefined
        ? textures.dataUrl(gameFileUrl(`textures/${file}`))
        : dataUrl(`data/terrains/${file}`);
    atlases.push(
      url === undefined || !isKtx2TextureUrl(url)
        ? undefined
        : prepareLightmapAtlas(await textures.loadData(url))
    );
  }

  // The vertex colours a shape standing on the interior is lit from (T-288); a missing file leaves the shape on the terrain's
  // ground colour, as before.
  const colors: (Uint8Array | undefined)[] = [];

  for (const index of entries.keys()) {
    const url = lightingUrl(`${mapId}_interior${String(index)}_vc.bin`);
    colors.push(
      url === undefined
        ? undefined
        : await fetch(url)
            .then(async (response) =>
              response.ok
                ? new Uint8Array(await response.arrayBuffer())
                : undefined
            )
            .catch(() => undefined)
    );
  }

  return createMatchInteriors(entries, models, {
    atlases,
    colors,
    fog,
    lighting,
    ...(shadow === undefined ? {} : { shadow })
  });
};
