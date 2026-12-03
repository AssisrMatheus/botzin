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
  mix,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  texture,
  uv,
  vec3,
  vec4
} from 'three/tsl';
import {
  type CompressedTexture,
  LinearFilter,
  type Material,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  type Node,
  type NodeBuilder,
  type Object3D,
  type Texture
} from 'three/webgpu';

import type {
  MaterialMapChannel,
  MaterialMapLayer,
  MaterialMapTarget
} from '../../engine/textures/material-maps.ts';
import type { SceneLighting } from '../stack/scene-lighting.ts';
import type { FogModel } from '../stack/world-fog.ts';

import {
  followTexture,
  isTextureSwapping
} from '../../engine/textures/live-textures.ts';
import {
  type MappedSurface,
  mappedSurface,
  shadeMappedSurface
} from '../shapes/node-materials.ts';
import { authoredChannelsOf } from '../stack/material-map-nodes.ts';
import {
  materialReflectionKey,
  trackReflectiveMaterial,
  withMaterialReflection
} from '../stack/material-reflection.ts';
import { RealtimeLambertModel } from '../stack/realtime-lambert.ts';
import { SHAPE_TEXENV_RGB_SCALE } from '../stack/shape-light.ts';
import { markModernFog } from '../stack/world-fog-layers-node.ts';
import { createInteriorFog, interiorBox } from './interior-fog.ts';

/**
 * The original's base texture is a byte bitmap whose mip levels are averaged in bytes (stock `extrudeMipLevels`, the
 * ordinary extruder the interior's texture type uses; `docs/research/world-lighting.md`, "Interior lighting (T-270)"), and
 * the fixed-function pipeline multiplies those bytes. A glTF colour texture is an sRGB texture, whose hardware mip chain
 * averages in linear light and so reads brighter at a distance (a bright texel dominates). The raw copy holds the same
 * bytes as plain data: the chain is then averaged in bytes and the sample is already the encoded value the product needs.
 * One per source texture, freed with it.
 */
const rawBaseTextures = new WeakMap<Texture, Texture>();

/**
 * Returns the byte-domain copy of an sRGB base texture (same pixels, no colour conversion, the original's filter). A raw
 * KTX2 (the Classic sibling) gets a chain generated in bytes like the original's; a compressed KTX2 keeps its baked chain.
 */
export const rawBaseTexture = (map: Texture) => {
  let raw = rawBaseTextures.get(map);

  if (raw === undefined) {
    raw = map.clone();
    raw.colorSpace = NoColorSpace;
    raw.flipY = map.flipY;
    raw.wrapS = map.wrapS;
    raw.wrapT = map.wrapT;
    raw.magFilter = map.magFilter;
    raw.minFilter = map.minFilter;
    raw.anisotropy = map.anisotropy;
    if ((map as Partial<CompressedTexture>).isCompressedTexture !== true) {
      raw.mipmaps = [];
      raw.generateMipmaps = true;
    }
    raw.needsUpdate = true;
    rawBaseTextures.set(map, raw);

    const freed = raw;

    // A texture quality swap gives `map` new pixels in place; the copy takes them too (`live-textures.ts`).
    followTexture(map, raw);
    /** Frees the copy with its source, but not on a swap's release (the map stays in use). */
    const free = () => {
      if (isTextureSwapping(map)) return;
      map.removeEventListener('dispose', free);
      rawBaseTextures.delete(map);
      freed.dispose();
    };
    map.addEventListener('dispose', free);
  }

  return raw;
};

/** The scene lighting an interior material follows: its model, and its generated maps' registration and sun. */
export type InteriorLighting = Pick<
  SceneLighting,
  | 'materialMapSun'
  | 'model'
  | 'trackMaterialMaps'
  | 'trackModelMaterial'
  | 'untrackMaterialMaps'
>;

/** The base texture times the instance's lightmap page, in the encoded domain. */
class LightmappedMaterial
  extends MeshBasicNodeMaterial
  implements MaterialMapTarget
{
  /** The base texture's byte-domain copy, when the material has one. */
  base: Texture | undefined;

  /** The instance's per-vertex haze and the fog colour it blends to (`interior-fog.ts`), when the interior fogs per vertex. */
  fogging: undefined | { haze: () => Node<'float'>; model: FogModel };

  /** Dev and debug builds only (T-287 readout): draw the interior black under the haze. The scene passes it; no URL is read here. */
  hazeOnly = false;

  /** The scene lighting whose model this material follows (T-453); without it the material is always baked. */
  lighting: InteriorLighting | undefined;

  /** The instance's lightmap atlas (`TEXCOORD_1` of the converted model addresses it). */
  readonly lightmap: Texture;

  /** The generated maps bound now (`material-maps.ts`); undefined builds the authored shader. */
  mapSurface: MappedSurface | undefined;

  /**
   * The projected shadows' multiplier (`projected-shadow-view.ts` `receiver`), applied to the lit colour before the haze:
   * `Shadow::smShadowMask` holds `InteriorObjectType` (stock `shadow.cc:17`), T-324.
   */
  shadow: Node<'vec3'> | undefined;

  /** The glTF base texture the generated maps belong to (`base` is its byte-domain copy). */
  sourceMap: null | Texture = null;

  /** The channels the glTF material carried (read once). */
  private authoredMaps: ReadonlySet<MaterialMapChannel> | undefined;

  /** Binds the atlas. */
  constructor(lightmap: Texture) {
    super();
    this.lightmap = lightmap;
  }

  /** Installs a bound layer (none: the authored shader again) and rebuilds the shader. */
  applyMaterialMaps(
    layers: readonly (MaterialMapLayer | undefined)[] | undefined
  ) {
    // The interior base shader explicitly samples raw UV0.
    this.mapSurface = mappedSurface(layers?.[0], null);
    this.needsUpdate = true;
  }

  /** The channels the glTF material carries itself. */
  authoredMapChannels() {
    this.authoredMaps ??= authoredChannelsOf(this);
    return this.authoredMaps;
  }

  /**
   * Gives each instance its own shader cache entry. three.js builds a node graph once per cache key and clones its
   * bindings from that first build, and a texture binding points at the first graph's texture node: instances that share
   * a model (so a cache key) would all sample the first instance's atlas; the same holds for the base texture of each
   * material, which this graph samples directly.
   */
  override customProgramCacheKey() {
    // Generated maps add their textures' ids (none bound: the key is unchanged).
    const key = `interior-lightmap-${String(this.lightmap.id)}-${String(this.base?.id)}-${this.shadow === undefined ? 'plain' : 'shadow'}${this.mapSurface?.key ?? ''}`;

    // T-459: a built Reflection quality level adds its key (empty in Classic, so the Classic key is unchanged).
    return `${this.realtime() ? `${key}:realtime` : key}${materialReflectionKey(this)}`;
  }

  /** The glTF base texture the generated maps belong to. */
  materialMapBases() {
    return [this.sourceMap ?? undefined];
  }

  /**
   * Computes the outgoing colour; three.js still applies alpha, clipping and fog around it. The real-time model (T-453)
   * drops the lightmap: the base texture, decoded, is the albedo of three.js's lighting over the sun and the ambient,
   * and the projected shadow and the per-vertex haze apply to that result as they do to the baked one.
   */
  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  override setupLighting(builder: NodeBuilder) {
    if (this.realtime()) {
      if (this.base) {
        diffuseColor.assign(
          vec4(
            sRGBTransferEOTF(texture(this.base, uv()).rgb) as Node<'vec3'>,
            diffuseColor.a
          )
        );
      }

      return this.finish(
        sRGBTransferOETF(super.setupLighting(builder)) as Node<'vec3'>,
        true
      );
    }

    const encoded = (
      this.base
        ? texture(this.base, uv()).rgb
        : sRGBTransferOETF(diffuseColor.rgb)
    ) as Node<'vec3'>;
    const lumel = texture(this.lightmap, uv(1)).rgb;

    const litColour = encoded
      .mul(lumel)
      .mul(SHAPE_TEXENV_RGB_SCALE)
      .clamp(0, 1);

    return this.finish(litColour, false);
  }

  /** The real-time model's Lambert; the basic model otherwise (never reached: the baked lighting returns first). */
  override setupLightingModel() {
    return this.realtime()
      ? new RealtimeLambertModel()
      : super.setupLightingModel();
  }

  /** The mapped normal when maps are bound; the basic material's geometric normal otherwise. */
  override setupNormal() {
    return this.mapSurface?.normal ?? super.setupNormal();
  }

  /**
   * The generated maps' shading (relief and the roughness lobe, `shadeMappedSurface`), the projected shadow, then the
   * per-vertex haze, over an encoded lit colour; decoded for the linear target.
   */
  private finish(encodedLit: Node<'vec3'>, realtime: boolean) {
    const surface = this.mapSurface;
    const litColour =
      surface === undefined || this.lighting === undefined
        ? encodedLit
        : (sRGBTransferOETF(
            shadeMappedSurface(
              sRGBTransferEOTF(encodedLit) as Node<'vec3'>,
              surface,
              this.lighting.materialMapSun(),
              realtime
            )
          ) as Node<'vec3'>);
    // Dev only (`?interiorhazeonly`, T-287): black lit colour, so a pixel is the fog colour times the haze.
    const shaded = this.shadow ? litColour.mul(this.shadow) : litColour;
    const lit = this.hazeOnly ? (vec3(0) as Node<'vec3'>) : shaded;
    // `GL_FOG` blends the encoded colour with the fog colour by the interpolated per-vertex haze (`interior-fog.ts`).
    const fogged = this.fogging
      ? mix(lit, vec3(this.fogging.model.colorEncodedNode), this.fogging.haze())
      : lit;

    // T-459: the reflective materials' term, faded by the per-vertex haze like the lit colour (none in Classic).
    return withMaterialReflection(
      this,
      sRGBTransferEOTF(fogged) as Node<'vec3'>,
      this.fogging ? this.fogging.haze().oneMinus() : undefined
    );
  }

  /** Whether the scene lighting asks for the real-time model. */
  private realtime() {
    return this.lighting?.model() === 'realtime';
  }
}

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
 * multiply the base texture by `lightmap`; returns the new materials, which the caller disposes with the instance. With
 * `lighting`, they follow its model: the real-time one drops the lightmap for three.js's lights (T-453).
 */
export const convertLightmappedMaterials = (
  root: Object3D,
  lightmap: Texture,
  fogging?: {
    /** Debug only: black lit colour, so a pixel is the fog colour times the haze. */
    readonly hazeOnly?: boolean;
    readonly model: FogModel;
    readonly terrain: {
      readonly heightOffset: number;
      readonly heightRange: number;
    };
  },
  shadow?: Node<'vec3'>,
  lighting?: InteriorLighting
) => {
  const interiorFog = fogging
    ? createInteriorFog(fogging.model, root, interiorBox(root), fogging.terrain)
    : undefined;
  const fog =
    fogging && interiorFog
      ? { haze: interiorFog.hazeNode, model: fogging.model }
      : undefined;
  const converted = new Map<Material, LightmappedMaterial>();
  /** Uses the same property transfer as three.js's WebGPU NodeLibrary, as `convertNodeMaterials` does. */
  const convert = (material: MeshStandardMaterial) => {
    let node = converted.get(material);

    if (node === undefined) {
      node = Object.assign(new LightmappedMaterial(lightmap), material);
      node.colorNode = materialColor;
      node.shadow = shadow;
      node.hazeOnly = fogging?.hazeOnly === true;
      // The lighting model follows the scene's (T-453); a model change rebuilds the shader.
      node.lighting = lighting;
      lighting?.trackModelMaterial(node);
      trackReflectiveMaterial(node);

      if (fog && interiorFog) {
        node.fogging = fog;
        node.fog = false;
        // T-455: under the Modern fog the interior is fogged per fragment by the layers (its per-vertex haze reads 0).
        markModernFog(node, 'fog');
        node.addEventListener('dispose', interiorFog.dispose);
      }

      if (
        material.map &&
        !material.transparent &&
        material.alphaTest === 0 &&
        material.map.image
      ) {
        node.base = rawBaseTexture(material.map);
        node.map = null;
      }
      node.sourceMap = material.map;
      if (lighting !== undefined) {
        // A lit interior surface takes generated maps (`material-maps.ts`); disposing the material frees them.
        const target = node;
        lighting.trackMaterialMaps(target);
        target.addEventListener('dispose', () => {
          lighting.untrackMaterialMaps(target);
        });
      }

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
