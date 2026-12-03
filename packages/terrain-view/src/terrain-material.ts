// TSL material for a Torque terrain block (T-014): the shell's only job here is to wire the layers the Rust
// loader returned into a node graph. Under real-time lighting (T-517), terrain uses a diffuse-only Lambert model
// (matching shapes and interiors) so smooth slopes never pick up MeshStandardNodeMaterial's dielectric GGX sheen.
import {
  BRDF_Lambert,
  diffuseColor,
  float,
  int,
  normalView,
  texture,
  uv,
  vec2,
  vec3
} from 'three/tsl';
import {
  DataArrayTexture,
  LinearFilter,
  MeshStandardNodeMaterial,
  type Node,
  PhongLightingModel,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture
} from 'three/webgpu';

import { BLOCK_SIZE } from './terrain-mesh.ts';

/** What three.js hands a lighting model's `direct` (r187 `LightingModel.js`, `AnalyticLightNode.js` `setupDirect`). */
type DirectInput = Parameters<PhongLightingModel['direct']>[0];

/** Direct reflection from the directional sun, after its shadow and cloud terms have been applied. */
type TerrainSunSpecular = (
  normal: Node<'vec3'>,
  roughness: Node<'float'>,
  lightDirection: Node<'vec3'>,
  radiance: Node<'vec3'>
) => Node<'vec3'>;

/** Optional sun-term hook on the lighting context (cloud shadows, `clouds.md`). */
type TerrainSunTermHook = (
  colour: Node<'vec3'>,
  lightNode: object,
  builder: unknown
) => Node<'vec3'>;

/**
 * Diffuse-only Lambert lighting model for terrain (T-517): matches `RealtimeLambertModel` on shapes and interiors with
 * a matte default. The optional roughness lobe receives the same shadowed light as the diffuse BRDF.
 */
// spec: docs/modern-rendering/lighting-shadows.md#terrain-diffuse-lighting-t-517
export class TerrainLambertModel extends PhongLightingModel {
  /** The optional mapped roughness and direct sun response supplied by the renderer. */
  constructor(
    private readonly terrainRoughness: Node<'float'> | null = null,
    private readonly sunSpecular?: TerrainSunSpecular
  ) {
    super(false);
  }

  /** `N.L` times the light (with optional `getSunTerm` cloud shadow) times the Lambert BRDF of the blended albedo. */
  override direct(input: DirectInput, builder?: unknown) {
    const getSunTerm = (
      builder as
        | undefined
        | { readonly context?: { readonly getSunTerm?: TerrainSunTermHook } }
    )?.context?.getSunTerm;
    const lightColor =
      getSunTerm === undefined
        ? (input.lightColor as Node<'vec3'>)
        : getSunTerm(
            input.lightColor as Node<'vec3'>,
            (input as { readonly lightNode?: object }).lightNode ?? {},
            builder
          );
    const lightDirection = input.lightDirection as Node<'vec3'>;
    const reflected = input.reflectedLight as unknown as {
      readonly directDiffuse: Node<'vec3'>;
      readonly directSpecular: Node<'vec3'>;
    };
    const dotNL = normalView.dot(lightDirection).clamp();
    const irradiance = lightColor.mul(dotNL);

    reflected.directDiffuse.addAssign(
      irradiance.mul(
        BRDF_Lambert({
          diffuseColor: diffuseColor.rgb
        }) as unknown as Node<'vec3'>
      )
    );
    const light = (
      input as {
        readonly lightNode?: {
          readonly light?: { readonly isDirectionalLight?: boolean };
        };
      }
    ).lightNode?.light;
    if (
      this.terrainRoughness &&
      this.sunSpecular &&
      light?.isDirectionalLight
    ) {
      reflected.directSpecular.addAssign(
        this.sunSpecular(
          normalView,
          this.terrainRoughness,
          lightDirection,
          lightColor
        )
      );
    }
  }
}

/**
 * Terrain node material extending `MeshStandardNodeMaterial` so existing material checks keep their contract while
 * swapping `PhysicalLightingModel` (GGX) for diffuse-only {@link TerrainLambertModel} in real-time lighting (T-517).
 */
// spec: docs/modern-rendering/lighting-shadows.md#terrain-diffuse-lighting-t-517
export class TerrainMaterial extends MeshStandardNodeMaterial {
  /** Optional response for a generated roughness input. */
  sunSpecular: TerrainSunSpecular | undefined;

  /** Matte terrain takes no PMREM environment reflection. */
  override setupEnvironment() {
    return null;
  }

  /** Diffuse-only Lambert instead of `PhysicalLightingModel` (zero GGX dielectric sheen). */
  override setupLightingModel() {
    // `@types/three` narrows `MeshStandardNodeMaterial.setupLightingModel` to `PhysicalLightingModel`, though
    // `NodeMaterial.setupLighting` accepts any `LightingModel` (`NodeMaterial.js:1119`).
    return new TerrainLambertModel(
      this.roughnessNode as Node<'float'> | null,
      this.sunSpecular
    ) as unknown as ReturnType<MeshStandardNodeMaterial['setupLightingModel']>;
  }

  /** The terrain model reads its optional roughness directly and needs no stock PBR variants. */
  override setupVariants() {
    // Intentionally empty: The lighting model reads its own graph inputs.
  }
}

/**
 * How many material repeats cross one block: a 256-texel source bitmap spans 8 grid squares, so 256 / 8 = 32
 * (`blender.cc`: `TEXELS_PER_SOURCE_EDGE_LOG2` 8, `SQUARES_PER_MIPMAP_EDGE_LOG2` 3).
 */
const REPEATS = 32;

/** Stores the weights as array layers so real-time lighting has room for its own texture bindings. */
const alphaTexture = (alphas: readonly Uint8Array[]) => {
  const texels = BLOCK_SIZE * BLOCK_SIZE;
  const data = new Uint8Array(texels * alphas.length);

  for (const [layer, alpha] of alphas.entries()) {
    data.set(alpha, layer * texels);
  }

  const map = new DataArrayTexture(data, BLOCK_SIZE, BLOCK_SIZE, alphas.length);

  map.format = RedFormat;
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
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const createTerrainMaterial = (
  alphaMaps: readonly Uint8Array[],
  materialTextures: readonly Texture[]
) => {
  const material = new TerrainMaterial();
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

  if (alphaMaps.length > 0) {
    const weights = alphaTexture(alphaMaps);
    const weightAt = texture(weights, uv());

    /** Frees the weight texture owned by this material. */
    const disposeWeights = () => {
      weights.dispose();
    };

    material.addEventListener('dispose', disposeWeights);
    // The generated material maps blend by these weights too (`scene-lighting.ts`), sharing this texture's sampler.
    material.userData.terrainWeights = weights;
    for (const [layer, bitmap] of materialTextures.entries()) {
      if (layer >= alphaMaps.length) break;
      const tileUv =
        'isCompressedTexture' in bitmap && bitmap.isCompressedTexture === true
          ? tiled
          : vec2(tiled.x, float(1).sub(tiled.y));

      color = color.add(
        texture(bitmap, tileUv).rgb.mul(weightAt.depth(int(layer)).r)
      );
    }
  }

  material.colorNode = color;
  material.metalness = 0;
  material.roughness = 1;

  return material;
};
