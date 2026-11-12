// T-270: the haze of an interior as the original draws it (`bin:0x598aa0`, stock `Interior::renderARB`). The fog is a second
// pass over the interior's polygons with the scene's 64x64 fog texture (`getFogTexture`), blend `GL_SRC_ALPHA` /
// `GL_ONE_MINUS_SRC_ALPHA`, `GL_REPLACE` (`bin:0x598c10-0x598d0f`), and one `(u, v)` per vertex written by
// `Interior::setupActivePolyList` (`bin:0x579220`, branch with `bin:0x576350` false): the fog-coordinate renderer (`bin:0x599660`)
// is not the one the original's frames show (`docs/research/world-lighting.md`, "Interior fog", the flat haze of the near
// deck that the 64-sample distance table gives).
//
// Texture (`SceneGraph::buildFogTexture`, `bin:0x5cd890`, stock `sceneGraph.cc:216-285`): 64 columns, column `i` holds the
// distance `visible * (1 - (i + 0.5) / 64)` (u = 0 is the visible distance, u = 1 the camera), 64 rows over the terrain's height
// range from `minHeight`, row `j` the camera-relative height `minHeight + (j + 0.5) * step - cameraZ`. The byte is
// `trunc((fog + haze) * 255)`, `haze = getHaze(distance)` and `fog` the volume term at the first column scaled by the ratio of
// successive distances per column, clamped to 255.
//
// Coordinates (`bin:0x579220`): `u = (visible - (depth + boxDistance)) / visible` with `depth = p . n / scale - n . closest`
// (no absolute value in this branch), `v = (worldZ - minHeight) / range`. The plane normal `n` is the unit vector from the
// camera to the nearest point of the interior's box (scaled), or, inside the box, `osCamVector`: column 1 of `mModelview`
// (rows right, forward, up in Torque's axes: stock `interiorInstance.cc:825`, `precipitation.cc:872`) taken as an object-space
// vector. The pass is drawn only when some corner of the box has a haze above `bin:0x728100` (`DAT_009495ff`).
import { HEIGHT_SCALE } from '@botzin/terrain-view/terrain-mesh';
import {
  clamp,
  float,
  positionLocal,
  positionWorld,
  texture,
  uniform,
  vec2,
  vertexStage
} from 'three/tsl';
import {
  Box3,
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  Matrix4,
  type Node,
  type Object3D,
  RedFormat,
  UnsignedByteType,
  Vector3
} from 'three/webgpu';

import type { FogModel } from './world-fog.ts';

/** The fog texture's side (`new GBitmap(64, 64)`, `sceneGraph.cc:223`). */
export const FOG_TEXTURE_SIZE = 64;

/**
 * The rows' height span (`SceneGraph::buildFogTexture`, stock `sceneGraph.cc:229-236`): the terrain block's root square,
 * `minHeight` and `max(maxHeight - minHeight, 5)` in world units (`fixedToFloat`, 11.5 fixed point). The root square's range is
 * the range of every height (`HYPOTHESIS`: stock `TerrainBlock::buildGridMap` takes min and max over the block).
 */
export const terrainHeightRange = (heights: Uint16Array) => {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;

  for (const raw of heights) {
    low = Math.min(low, raw);
    high = Math.max(high, raw);
  }

  return {
    heightOffset: low * HEIGHT_SCALE,
    heightRange: Math.max((high - low) * HEIGHT_SCALE, 5)
  };
};

/** The model's two terms, as `buildFogTexture` calls them. */
export type FogTerms = Pick<
  FogModel,
  'rampAt' | 'visibleDistance' | 'volumeAt'
>;

/** What `buildFogTexture` reads besides the fog model. */
export type FogTextureInputs = {
  /** The camera's height (Torque Z). */
  readonly cameraZ: number;
  /** `mHeightOffset`: the terrain block's minimum height. */
  readonly heightOffset: number;
  /** The height range of the rows, at least 5 (`getMax(maxHeight - minHeight, 5)`). */
  readonly heightRange: number;
};

/**
 * Fills `bytes` (64 x 64, row-major, one byte per texel) as `SceneGraph::buildFogTexture` does. Allocation-free.
 */
export const buildFogTexels = (
  bytes: Uint8Array,
  terms: FogTerms,
  inputs: FogTextureInputs
) => {
  const size = FOG_TEXTURE_SIZE;
  const visible = terms.visibleDistance;
  const step = visible / size;
  const heightStep = inputs.heightRange / size;
  const start = visible - visible / (size * 2);

  for (let row = 0; row < size; row += 1) {
    const height =
      inputs.heightOffset + heightStep / 2 + row * heightStep - inputs.cameraZ;
    let fog = terms.volumeAt(inputs.cameraZ, start, height);

    for (let column = 0; column < size; column += 1) {
      const distance = start - column * step;
      const next = distance - step;
      const value = Math.trunc((fog + terms.rampAt(distance)) * 255);

      bytes[row * size + column] = Math.min(255, Math.max(0, value));
      fog *= next / distance;
    }
  }
};

/** One placed interior's fog inputs: shared by the materials of the instance, updated once per render. */
export const createInteriorFog = (
  fog: FogModel,
  root: Object3D,
  box: Box3,
  terrain: { readonly heightOffset: number; readonly heightRange: number }
) => {
  const bytes = new Uint8Array(FOG_TEXTURE_SIZE * FOG_TEXTURE_SIZE);
  const fogTexture = new DataTexture(
    bytes,
    FOG_TEXTURE_SIZE,
    FOG_TEXTURE_SIZE,
    RedFormat,
    UnsignedByteType
  );

  fogTexture.magFilter = LinearFilter;
  fogTexture.minFilter = LinearFilter;
  fogTexture.wrapS = ClampToEdgeWrapping;
  fogTexture.wrapT = ClampToEdgeWrapping;
  fogTexture.generateMipmaps = false;
  fogTexture.needsUpdate = true;

  const normalOverScale = uniform(new Vector3(0, 0, 1));
  const offset = uniform(0);
  const boxDistance = uniform(0);
  const live = uniform(0);
  const camera = new Vector3();
  const closest = new Vector3();
  const toBox = new Vector3();
  const direction = new Vector3();
  const scale = new Vector3();
  const inverse = new Matrix4();
  const corner = new Vector3();
  const world = new Vector3();
  let builtAt = Number.NaN;

  /** The haze of the box's corner `index` (`bin:0x579220`'s eight-corner loop, with the absolute value). */
  const cornerHaze = (index: number, cameraY: number) => {
    corner.set(
      index & 1 ? box.max.x : box.min.x,
      index & 2 ? box.max.y : box.min.y,
      index & 4 ? box.max.z : box.min.z
    );

    const depth =
      Math.abs(
        corner.dot(direction) / scale.x - direction.dot(closest) /* plane */
      ) + boxDistance.value;

    world.copy(corner).applyMatrix4(root.matrixWorld);

    return fog.hazeAt(cameraY, depth, world.y - cameraY);
  };

  normalOverScale.onRenderUpdate(({ camera: view }) => {
    if (view === null) {
      return;
    }

    root.updateWorldMatrix(true, false);
    scale.setFromMatrixScale(root.matrixWorld);
    camera.setFromMatrixPosition(view.matrixWorld);

    const cameraY = camera.y;

    root.worldToLocal(camera);
    box.clampPoint(camera, closest);
    toBox.subVectors(closest, camera).multiplyScalar(scale.x);

    const distance = toBox.length();

    if (distance === 0) {
      // `osCamVector` (`interiorInstance.cc:825`): column 1 of the modelview, whose rows are right, forward and up in
      // Torque's axes, is `(right.y, forward.y, up.y)` there; in this scene's axes (Torque Z is Y, Torque Y is -Z) it is
      // `-(c0.z, c1.z, c2.z)` for the camera's matrix columns `c`. It is then moved into the interior's frame as a vector.
      const e = view.matrixWorld.elements;

      direction.set(-e[2], -e[6], -e[10]);
      direction.transformDirection(inverse.copy(root.matrixWorld).invert());
    } else {
      direction.copy(toBox).divideScalar(distance);
    }

    direction.normalize();
    offset.value = -direction.dot(closest);
    boxDistance.value = distance;
    normalOverScale.value.copy(direction).divideScalar(scale.x);

    let any = false;

    for (let index = 0; index < 8 && !any; index += 1) {
      any = cornerHaze(index, cameraY) > 0;
    }

    live.value = any ? 1 : 0;

    if (cameraY !== builtAt) {
      builtAt = cameraY;
      buildFogTexels(bytes, fog, { cameraZ: cameraY, ...terrain });
      fogTexture.needsUpdate = true;
    }
  });

  /** The interpolated `(u, v)` of a vertex and the haze the fog texture gives at them, per fragment. */
  const hazeNode = (): Node<'float'> => {
    const depth = positionLocal
      .dot(normalOverScale)
      .add(offset)
      .add(boxDistance);
    const u = float(fog.visibleDistance).sub(depth).div(fog.visibleDistance);
    const v = positionWorld.y
      .sub(terrain.heightOffset)
      .div(terrain.heightRange);
    const coordinate = vertexStage(vec2(u, v));

    return clamp(texture(fogTexture, coordinate).r, 0, 1).mul(live);
  };

  /** Frees the fog texture. */
  const dispose = () => {
    fogTexture.dispose();
  };

  return { dispose, hazeNode };
};

/** The interior's box in its own frame, from its meshes (identity transforms: `dif-to-gltf` writes the points in place). */
export const interiorBox = (root: Object3D) => {
  root.updateWorldMatrix(false, true);

  return new Box3().setFromObject(root);
};
