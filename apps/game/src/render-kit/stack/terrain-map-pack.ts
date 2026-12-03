// The terrain's generated material maps packed on the GPU into one array texture (`material-maps.ts`): layer `i` holds
// colour layer `i`'s normal (RGB), layer `count + i` its height (R) and roughness (G). three binds one sampler per
// texture, and a terrain blending several layers with three maps each would pass WebGPU's 16 samplers per fragment
// stage; packed, every layer's maps cost one sampler. A missing map is written neutral: a flat normal, mid height, full
// roughness. The pack is linear data with its own mip chain, repeat-wrapped like the colour layers.
import { float, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import {
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  type Node,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  type Texture,
  UnsignedByteType,
  type WebGPURenderer
} from 'three/webgpu';

import type { MaterialMapLayer } from '../../engine/textures/material-maps.ts';

/** The pack's largest side: the biggest bound map's, up to this (memory: 2 x layers x side^2 x 4 bytes, plus mips). */
export const TERRAIN_PACK_MAX_SIZE = 1024;

/** The packed maps of a terrain; `dispose` frees the GPU array. */
export type TerrainMapPack = Readonly<{
  /** The layers the pack holds (the terrain's colour layers). */
  count: number;
  dispose: () => void;
  /** Which channels some layer has. */
  has: Readonly<{ height: boolean; normal: boolean; roughness: boolean }>;
  /** The array texture: normals in layers `[0, count)`, height and roughness in `[count, 2 count)`. */
  texture: Texture;
}>;

/** Packs a terrain's bound maps; undefined when nothing is bound. */
export type TerrainMapPacker = (
  layers: readonly (MaterialMapLayer | undefined)[],
  count: number
) => TerrainMapPack | undefined;

/** A map's side, from its image. */
const sideOf = (map: Texture) => {
  const image = map.image as null | { height?: unknown; width?: unknown };
  return Math.max(
    typeof image?.width === 'number' ? image.width : 1,
    typeof image?.height === 'number' ? image.height : 1
  );
};

/** The UV a map is read at: a raw map flipped, as the terrain's colour layers are (`scene-lighting.ts`). */
const readUv = (map: Texture): Node<'vec2'> =>
  (map as { isCompressedTexture?: boolean }).isCompressedTexture === true
    ? uv()
    : vec2(uv().x, float(1).sub(uv().y));

/**
 * The pack side for the bound maps: the largest map's, a power of two between 64 and {@link TERRAIN_PACK_MAX_SIZE}.
 * @param layers the bound maps
 * @returns the side in texels
 */
export const terrainPackSize = (
  layers: readonly (MaterialMapLayer | undefined)[]
) => {
  let side = 64;
  for (const layer of layers)
    for (const map of [layer?.normal, layer?.height, layer?.roughness])
      if (map !== undefined) side = Math.max(side, sideOf(map));
  return Math.min(TERRAIN_PACK_MAX_SIZE, 2 ** Math.ceil(Math.log2(side)));
};

/**
 * Creates the renderer's terrain map packer, or none for a renderer that cannot draw into a target (tests without a
 * GPU), which leaves the terrain's maps unbound.
 * @param renderer the scene's renderer
 * @returns the packer
 */
export const createTerrainMapPacker = (
  renderer: WebGPURenderer
): TerrainMapPacker | undefined => {
  const able = renderer as Partial<WebGPURenderer>;
  if (
    typeof able.setRenderTarget !== 'function' ||
    typeof able.getRenderTarget !== 'function' ||
    typeof able.render !== 'function'
  )
    return undefined;
  return (layers, count) => {
    const has = {
      height: layers.some((layer) => layer?.height !== undefined),
      normal: layers.some((layer) => layer?.normal !== undefined),
      roughness: layers.some((layer) => layer?.roughness !== undefined)
    };
    if (count === 0 || (!has.height && !has.normal && !has.roughness))
      return undefined;
    const side = terrainPackSize(layers);
    const target = new RenderTarget(side, side, {
      colorSpace: NoColorSpace,
      depth: 2 * count,
      depthBuffer: false,
      generateMipmaps: true,
      magFilter: LinearFilter,
      minFilter: LinearMipmapLinearFilter,
      type: UnsignedByteType,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping
    });
    const placeholder = new NodeMaterial();
    const quad = new QuadMesh(placeholder);
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const level = renderer.getActiveMipmapLevel();
    /** Draws one layer of the pack. */
    const draw = (layer: number, colour: Node<'vec4'>) => {
      const material = new NodeMaterial();
      material.fragmentNode = colour;
      material.depthTest = false;
      material.depthWrite = false;
      quad.material = material;
      try {
        renderer.setRenderTarget(target, layer);
        quad.render(renderer);
      } finally {
        material.dispose();
      }
    };
    try {
      for (let at = 0; at < count; at += 1) {
        const maps = layers[at];
        const normal = maps?.normal;
        const height = maps?.height;
        const roughness = maps?.roughness;
        draw(
          at,
          vec4(
            normal === undefined
              ? vec3(0.5, 0.5, 1)
              : texture(normal, readUv(normal)).rgb,
            1
          )
        );
        draw(
          count + at,
          vec4(
            height === undefined
              ? float(0.5)
              : texture(height, readUv(height)).r,
            roughness === undefined
              ? float(1)
              : texture(roughness, readUv(roughness)).r,
            0,
            1
          )
        );
      }
    } catch (error) {
      // A failed pass leaves no half-built pack behind.
      target.dispose();
      throw error;
    } finally {
      renderer.setRenderTarget(previous, face, level);
      // The quad's geometry is three's shared one: only the placeholder material is this pass's.
      placeholder.dispose();
    }
    return {
      count,
      /** Frees the GPU array. */
      dispose: () => {
        target.dispose();
      },
      has,
      texture: target.texture
    };
  };
};
