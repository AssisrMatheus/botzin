// TSL material for a Torque terrain block (T-014): the shell's only job here is to wire the layers the Rust
// loader returned into a node graph.
import { float, texture, uv, vec2, vec3 } from 'three/tsl';
import {
  DataTexture,
  LinearFilter,
  MeshStandardNodeMaterial,
  type Node,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  UnsignedByteType
} from 'three/webgpu';

import { BLOCK_SIZE } from './terrain-mesh.ts';

/**
 * How many material repeats cross one block: a 256-texel source bitmap spans 8 grid squares, so 256 / 8 = 32
 * (`blender.cc`: `TEXELS_PER_SOURCE_EDGE_LOG2` 8, `SQUARES_PER_MIPMAP_EDGE_LOG2` 3).
 */
const REPEATS = 32;

/** Wraps one opacity map in a filtered, repeating single-channel texture. */
const alphaTexture = (alpha: Uint8Array) => {
  const map = new DataTexture(
    alpha,
    BLOCK_SIZE,
    BLOCK_SIZE,
    RedFormat,
    UnsignedByteType
  );

  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.needsUpdate = true;

  return map;
};

/**
 * Builds the terrain material. As in the original blender, the colour is the sum of each material bitmap
 * weighted by its bilinearly filtered opacity map (`blender.cc`, `doSquare4`: `sum(alpha_i * texel_i)`).
 */
export const createTerrainMaterial = (
  alphaMaps: readonly Uint8Array[],
  materialTextures: readonly Texture[]
) => {
  const material = new MeshStandardNodeMaterial();
  // The mesh UV sits on texel centres so the alpha maps line up with the vertices; the material tiles start at the
  // square's corner (`bin:0x602a46`: `(x & 7)` squares into the source bitmap), so the half texel is removed here.
  const tiled = uv()
    .sub(vec2(0.5 / BLOCK_SIZE))
    .mul(REPEATS);

  for (const map of materialTextures) {
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
    if (
      'isCompressedTexture' in map &&
      map.isCompressedTexture === true &&
      map.colorSpace !== SRGBColorSpace
    ) {
      throw new Error('terrain KTX2 colour space differs from sRGB');
    }
    map.colorSpace = SRGBColorSpace;
  }

  let color: Node<'vec3'> = vec3(float(0));

  for (const [layer, alpha] of alphaMaps.entries()) {
    const bitmap = materialTextures[layer];

    if (bitmap !== undefined) {
      color = color.add(
        texture(
          bitmap,
          'isCompressedTexture' in bitmap && bitmap.isCompressedTexture === true
            ? tiled
            : vec2(tiled.x, float(1).sub(tiled.y))
        ).rgb.mul(texture(alphaTexture(alpha), uv()).r)
      );
    }
  }

  material.colorNode = color;
  material.metalness = 0;
  material.roughness = 1;

  return material;
};
