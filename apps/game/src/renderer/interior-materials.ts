// T-270: an interior draws as the original's lightmap renderer does (`bin:0x598aa0`, stock `Interior::renderARB`): the
// instance's lightmap page on texture unit 0 with `GL_REPLACE`, the base texture on unit 1 with `GL_MODULATE` that
// `bin:0x65c1d0` (called from `bin:0x598aa0`) turns into `GL_COMBINE` with `GL_RGB_SCALE` 2.0 (`bin:0x71c7cc` holds `2.0f`), blend
// `GL_ONE`/`GL_ZERO` and colour (1, 1, 1, 1): `2 * base * lightmap`, saturated. Both units hold 8-bit encoded values and the product is
// stored as an 8-bit encoded value, so it is `base * lightmap` in the encoded domain, not in linear light (the blends of
// T-207, T-245 and T-217 were wrong for that reason). The renderer's targets are linear, so the base colour is encoded
// first and the product decoded again, as `scene-lighting.ts` does for the shapes' texture-environment product.
import {
  diffuseColor,
  materialColor,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture,
  uv
} from 'three/tsl';
import {
  DataTexture,
  LinearFilter,
  type Material,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  type Node,
  type Object3D,
  RGBAFormat,
  type Texture,
  UnsignedByteType
} from 'three/webgpu';

import { SHAPE_TEXENV_RGB_SCALE } from './shape-light.ts';

/** The base texture times the instance's lightmap page, in the encoded domain. */
class LightmappedMaterial extends MeshBasicNodeMaterial {
  /** The instance's lightmap atlas (`TEXCOORD_1` of the converted model addresses it). */
  readonly lightmap: Texture;

  /** Binds the atlas. */
  constructor(lightmap: Texture) {
    super();
    this.lightmap = lightmap;
  }

  /**
   * Gives each instance its own shader cache entry. three.js builds a node graph once per cache key and clones its
   * bindings from that first build, and a texture binding points at the first graph's texture node: instances that share
   * a model (so a cache key) would all sample the first instance's atlas.
   */
  override customProgramCacheKey() {
    return `interior-lightmap-${String(this.lightmap.id)}`;
  }

  /** Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. */
  override setupLighting() {
    const encoded = sRGBTransferOETF(diffuseColor.rgb) as Node<'vec3'>;
    const lumel = texture(this.lightmap, uv(1)).rgb;

    return sRGBTransferEOTF(
      encoded.mul(lumel).mul(SHAPE_TEXENV_RGB_SCALE).clamp(0, 1)
    ) as Node<'vec3'>;
  }
}

/**
 * Loads one instance's atlas as raw 8-bit RGBA texels: the image is decoded without colour conversion and its bytes
 * become a `DataTexture`, so no loader, orientation flag or colour management can change a lumel. Rejects when the file
 * is absent, so the caller leaves that instance on the scene lighting.
 */
export const loadLightmapAtlas = async (url: string) => {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `lightmap atlas ${url} answered ${String(response.status)}`
    );
  }

  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none'
  });
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
    '2d',
    { colorSpace: 'srgb', willReadFrequently: true }
  );

  if (context === null) {
    throw new Error('no 2D canvas to read the lightmap atlas');
  }

  context.drawImage(bitmap, 0, 0);

  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const map = new DataTexture(
    new Uint8Array(data.buffer),
    bitmap.width,
    bitmap.height,
    RGBAFormat,
    UnsignedByteType
  );

  bitmap.close();

  return prepareLightmapAtlas(map);
};

/**
 * Prepares a lightmap atlas as data, not colour: raw 8-bit values, bilinear (the original's lightmap handles are
 * `GL_LINEAR`; whether they have mip levels is not established, and the page edges would bleed in an atlas), clamped.
 * The atlas is one image of stacked pages, so a sample inside a page never reaches a neighbour: the coordinates stay at
 * least half a texel inside it (`work/t-270`, the `botzin-dif` asset test).
 */
export const prepareLightmapAtlas = (map: Texture) => {
  map.colorSpace = NoColorSpace;
  map.flipY = false;
  map.generateMipmaps = false;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.needsUpdate = true;

  return map;
};

/**
 * Replaces the glTF materials of one placed interior (a clone that shares its model's geometry) with materials that
 * multiply the base texture by `lightmap`; returns the new materials, which the caller disposes with the instance.
 */
export const convertLightmappedMaterials = (
  root: Object3D,
  lightmap: Texture
) => {
  const converted = new Map<Material, LightmappedMaterial>();
  /** Uses the same property transfer as three.js's WebGPU NodeLibrary, as `convertNodeMaterials` does. */
  const convert = (material: MeshStandardMaterial) => {
    let node = converted.get(material);

    if (node === undefined) {
      node = Object.assign(new LightmappedMaterial(lightmap), material);
      node.colorNode = materialColor;
      converted.set(material, node);
    }

    return node;
  };

  root.traverse((object) => {
    if (!(object instanceof Mesh)) {
      return;
    }

    const mesh = object as Mesh;
    const material = mesh.material;

    mesh.material = Array.isArray(material)
      ? material.map((item) =>
          item instanceof MeshStandardMaterial ? convert(item) : item
        )
      : material instanceof MeshStandardMaterial
        ? convert(material)
        : material;
  });

  return [...converted.values()];
};
