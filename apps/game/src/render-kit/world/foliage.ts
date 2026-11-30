// world_1's foliage as three.js objects (T-097): stock `fxFoliageReplicator` billboards (`fxFoliageReplicator.cc:1280`).
// Placement is computed by Rust/WASM; this draws the result as one instanced draw call. Each billboard is a quad that
// turns about the vertical to face the camera's right axis: the engine clears the model-view matrix's first two columns
// (`dglMultMatrix` then `ModelView.setColumn(0, XRotation)`, `fxFoliageReplicator.cc:1512`), which leaves the quad's
// width along the eye's x axis and its height along the world's z. Colour is the texture alone (no lighting, no
// luminance wobble: `LightOn` is 0); alpha is the texel times a fade over the view distance, and texels at or under
// `AlphaCutoff` are dropped. The engine also fades by fog; world_1's fog starts at 300 and the foliage is gone by 60,
// so the factor there is 0 (`worldFogFactor`).
import {
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  float,
  materialColor,
  positionGeometry,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  SRGBColorSpace,
  type Texture
} from 'three/webgpu';

import type { FoliageItem, TerrainGround } from './foliage-placement.ts';
import type { FoliageReplicator } from './map-environment.ts';

import { placeFoliageWasm } from './foliage-wasm.ts';
import { foliageBillboardSway } from './foliage-wind.ts';
import { WORLD_1_FOLIAGE } from './world-foliage.ts';

/** Builds the instanced billboard mesh for placed items and the foliage texture. */
export const createFoliageMesh = (
  items: readonly FoliageItem[],
  map: Texture,
  replicator: FoliageReplicator = WORLD_1_FOLIAGE
) => {
  const geometry = new InstancedBufferGeometry();

  // A unit quad: x across (centred), y up from the foot; v 0 is the image's top row (the texture is not flipped).
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const offsets = new Float32Array(items.length * 3);
  const sizes = new Float32Array(items.length * 3);

  for (const [index, item] of items.entries()) {
    // Torque `(x, y, z)` is the scene's `(x, z, -y)`.
    offsets.set([item.x, item.z, -item.y], index * 3);
    // Width, height, and a mirror sign: a flipped item swaps the texture's left and right (`LeftTexPos`).
    sizes.set([item.width, item.height, item.flipped ? -1 : 1], index * 3);
  }

  geometry.setAttribute(
    'foliageOffset',
    new InstancedBufferAttribute(offsets, 3)
  );
  geometry.setAttribute('foliageSize', new InstancedBufferAttribute(sizes, 3));
  geometry.instanceCount = items.length;

  map.flipY = false;
  map.colorSpace = SRGBColorSpace;

  const material = new MeshBasicNodeMaterial();
  const offset = attribute('foliageOffset', 'vec3');
  const size = attribute('foliageSize', 'vec3');
  // The camera's right axis in the world: its world matrix applied to the direction (1, 0, 0).
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;

  material.map = map;
  material.colorNode = materialColor;
  const height = positionGeometry.y.mul(size.y);

  // The Modern sway (`foliage-wind.ts`): the item's top leans with the wind, its foot stays; zero under Classic.
  material.positionNode = offset
    .add(right.mul(positionGeometry.x.mul(size.x).mul(size.z)))
    .add(vec3(0, 1, 0).mul(height))
    .add(foliageBillboardSway(offset, height, size.y));
  // ItemAlpha (`fxFoliageReplicator.cc:1546`): 1, fading to 0 over `FadeOutRegion` below `ViewClosest` and over
  // `FadeInRegion` beyond `ViewDistance`; outside both regions it is 0 or less and the item is not drawn.
  const distance = offset.sub(cameraPosition).length();
  const nearFade = float(1).sub(
    float(replicator.viewClosest)
      .sub(distance)
      .mul(1 / replicator.fadeOutRegion)
  );
  const farFade = float(1).sub(
    distance.sub(replicator.viewDistance).mul(1 / replicator.fadeInRegion)
  );

  material.opacityNode = nearFade.min(farFade).clamp(0, 1);
  material.alphaTest = replicator.alphaCutoff;
  material.transparent = true;
  material.side = DoubleSide;

  const mesh = new Mesh(geometry, material);

  mesh.name = 'foliage';
  // The positions are computed on the GPU, so the geometry's own bounds say nothing about where the items draw.
  mesh.frustumCulled = false;

  return mesh;
};

/** Places a map's foliage (world_1's by default) on the terrain and returns its mesh, or the reason it cannot be placed. */
export const createFoliage = async (
  terrain: TerrainGround,
  statics: Object3D,
  map: Texture,
  replicator: FoliageReplicator = WORLD_1_FOLIAGE
) => {
  const items = await placeFoliageWasm(replicator, terrain, statics);

  if (items instanceof Error) {
    return items;
  }

  return { items, mesh: createFoliageMesh(items, map, replicator) };
};
