// Dev-only loading of a map's `fxShapeReplicator` shapes (T-264) and the draw of their replicas (`replicated-shapes.ts`,
// T-230). The replicas' positions come from the simulation (`botzin_sim_replicas_*`), which needs a session; the converted
// models of the replicators' shapes need only the content, so they load with the scene.
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { type Object3D } from 'three/webgpu';

import type { SceneLighting } from '../../../render-kit/stack/scene-lighting.ts';

import { gameFileUrl } from '../../../engine/assets/game-files.ts';
import { convertNodeMaterials } from '../../../render-kit/shapes/node-materials.ts';
import { disposeShapeResources } from '../../../render-kit/shapes/shape-template.ts';
import {
  createReplicatedShapes,
  type ReplicatorEntry
} from './replicated-shapes.ts';

/** Indicates that the replicators of the content are malformed. */
class MatchReplicasError extends Error {
  readonly name = 'MatchReplicasError';
}

/** A replicator's shape: folders and a file of word characters and a `.dts`, so the dev route stays in its directory. */
const REPLICATOR_SHAPE = /^\w+(?:\/\w+)*\.dts$/i;

/** The URL of a replicated shape's converted model. */
export const replicaModelUrl = (shape: string) =>
  gameFileUrl(shape.replace(/\.dts$/i, '.ktx2.glb'));

/** Reads a map's replicators from the content: none for a map without any, or reports malformed content. */
export const readReplicators = (content: unknown, mapId: string) => {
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
      ? Reflect.get(map, 'replicators')
      : undefined;

  if (list === undefined) {
    return [] as ReplicatorEntry[];
  }

  if (!Array.isArray(list)) {
    return new MatchReplicasError('replicators is not a list');
  }

  const entries: ReplicatorEntry[] = [];

  for (const raw of list as unknown[]) {
    const shape: unknown =
      typeof raw === 'object' && raw !== null
        ? Reflect.get(raw, 'shape')
        : undefined;

    if (typeof shape !== 'string' || !REPLICATOR_SHAPE.test(shape)) {
      return new MatchReplicasError('invalid replicator shape');
    }

    entries.push({ shape });
  }

  return entries;
};

/**
 * Loads the converted model of every shape the map's replicators name, once per shape. `draw` builds the instanced draw from
 * the simulation's replica records (the placement is deterministic, so one build serves every restart) and `dispose` frees
 * the draw and the models.
 */
export const loadMatchReplicas = async (
  content: unknown,
  mapId: string,
  ktx: KTX2Loader,
  lighting: SceneLighting
) => {
  const replicators = readReplicators(content, mapId);

  if (replicators instanceof Error) {
    return replicators;
  }

  const loader = new GLTFLoader().setKTX2Loader(ktx);
  const models = new Map<string, Object3D>();

  for (const { shape } of replicators) {
    if (!models.has(shape)) {
      const gltf = await loader.loadAsync(replicaModelUrl(shape));

      convertNodeMaterials(gltf.scene, lighting);
      models.set(shape, gltf.scene);
    }
  }

  let drawn: ReturnType<typeof createReplicatedShapes> | undefined;

  return {
    /** The map has replicators, so the simulation's records are worth reading. */
    any: replicators.length > 0,
    /** Frees the draw's instance buffers and the models' geometry, materials and textures. */
    dispose: () => {
      if (drawn !== undefined && !(drawn instanceof Error)) {
        drawn.group.removeFromParent();
        drawn.dispose();
      }

      drawn = undefined;

      for (const model of models.values()) {
        disposeShapeResources(model);
      }
    },
    /** Builds the draw once from the records; a second call returns the first draw. Undefined for no records. */
    draw: (floats: Float32Array) => {
      if (drawn === undefined && floats.length > 0) {
        drawn = createReplicatedShapes(replicators, floats, models);
      }

      return drawn;
    }
  };
};
