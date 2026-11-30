// The river as a three/tsl node material (T-087), after the stock fluid renderer: `fluid::Render` draws the surface
// in passes with `glBlendFunc` (`vendor/tge14/$HWNDPARENT/engine/terrain/fluidRender.cc:139-584`, the depth-map path
// `UseDepthMask` selects): the surface texture twice (the second rotated 30 degrees and scaled by the parallax), the
// shore texture, a specular term, an environment term and the fog. The textured passes carry the depth map's alpha, built
// from the terrain under the water (`water-depth.ts`). One draw composes the same passes in the shader.
//
// How it differs from the original, on purpose:
//  - the original builds a quadtree of vertices (`fluidQuadTree.cc`); this draws a regular high-detail grid.
//    Reflection colours and texture coordinates are interpolated from those grid vertices.
//  - the original blends each pass into an 8-bit sRGB-encoded framebuffer. three.js composites in a linear half-float
//    buffer and encodes at the end (`Renderer.needsFrameBufferTarget`), so the passes are composed here in the
//    encoded domain and converted once. Opaque water (depth at least the shore depth) preserves this blend domain;
//    translucent shallows approximate it.
//  - the original warps the surface near the eye; the match camera is never close to the water (not drawn).
//
// A block with `UseDepthMask 0` takes the original's single-texture path instead (`water-liquid.ts`): no depth maps, no shore
// and no specular pass, the surface texture generated from the fluid-space position and drawn twice at `surfaceOpacity`.
import {
  cameraPosition,
  cos,
  float,
  length,
  max,
  positionLocal,
  positionWorld,
  pow,
  select,
  sin,
  sqrt,
  sRGBTransferEOTF,
  texture as textureNode,
  uniform,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataTexture,
  FrontSide,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RedFormat,
  RepeatWrapping,
  type Texture,
  UnsignedByteType,
  Vector4
} from 'three/webgpu';

import type { FogModel } from '../stack/world-fog.ts';
import type {
  LiquidClassicNodes,
  LiquidHook,
  LiquidKind,
  LiquidSurface
} from './liquid-surface.ts';

import { markModernFog } from '../stack/world-fog-layers-node.ts';
import { waterBlockHazeNode } from '../stack/world-fog-water.ts';
import {
  type LiquidReflection,
  liquidReflects,
  type ReflectiveSurface
} from './liquid-reflection.ts';
import { DEPTH_MAP_RESOLUTION, fluidRegion } from './water-depth.ts';
import { createEyeTest, WARP_MARGIN } from './water-eye.ts';
import {
  baseDriftOf,
  flowDriftOf,
  isLavaLiquid,
  lookOf,
  SECOND_LAYER_DEGREES,
  TEXGEN_SCALE
} from './water-liquid.ts';
import {
  type AcceptedBlocks,
  acceptsFluidSpace,
  tiledCells
} from './water-mask.ts';
import {
  type ReflectionMath,
  waterEnvironmentVertex,
  waterSpecularVertex
} from './water-reflection.ts';
import { FLUID_SPACE_OFFSET } from './world-environment.ts';

/** `m_WaveFactor = m_WaveAmplitude * 0.25` (`fluidSupport.cc:433`). */
const WAVE_FACTOR = 0.25;
/** The wave's spatial frequency (`fluidQuadTree.cc:840`: `X * 0.05`). */
const WAVE_FREQUENCY = 0.05;
/** The second surface layer is rotated this much (`fluidRender.cc:201`: `glRotatef(30...)`). */
const SECOND_LAYER_ROTATION = (SECOND_LAYER_DEGREES * Math.PI) / 180;
/** The specular mask's texture matrix scale (`fluidRender.cc:474`: `glScalef(0.2, 0.2, 0.2)`; `bin:0x721f8c`). */
const SPECULAR_MASK_SCALE = Math.fround(0.2);

/** TSL arithmetic for the reflection expressions, constructed once when the material is created. */
const reflectionMath: ReflectionMath<Node<'float'>> = {
  /** Adds scalar nodes. */
  add: (a, b) => a.add(b),
  /** Clamps a scalar node. */
  clamp: (x, low, high) => x.clamp(low, high),
  /** Takes a cosine. */
  cos: (x) => cos(x),
  /** Divides scalar nodes. */
  div: (a, b) => a.div(b),
  /** Builds a literal node. */
  literal: (value) => float(value),
  /** Clamps a scalar node below zero. */
  maxZero: (x) => max(x, 0),
  /** Multiplies scalar nodes. */
  mul: (a, b) => a.mul(b),
  /** Raises a node to a power. */
  pow: (a, exponent) => pow(a, exponent),
  /** Takes a sine. */
  sin: (x) => sin(x),
  /** Takes a square root. */
  sqrt: (x) => sqrt(x),
  /** Subtracts scalar nodes. */
  sub: (a, b) => a.sub(b)
};

/** What the water is built from. */
export type WaterOptions = {
  /**
   * The terrain height under a fluid-space point, for the Modern liquids' metric depth texture (T-461); unset takes the
   * block as `shoreDepth` deep. Classic never reads it.
   */
  readonly bedHeight?: (x: number, y: number) => number | undefined;
  /** The blocks the original draws: the fluid's accept mask (`water-mask.ts`); the mesh holds only their triangles. */
  readonly blocks: AcceptedBlocks;
  /** The depth maps of a `UseDepthMask 1` block; `undefined` for the single-texture path, which builds none. */
  readonly depthMaps:
    | undefined
    | {
        readonly shore: Uint8Array;
        readonly surface: Uint8Array;
      };
  /** The Modern model the block takes (T-461, `liquidKindOf`); unset: lava by type, water otherwise. */
  readonly kind?: LiquidKind;
  readonly params: WaterParams;
  /** How far past the terrain's period the surface is drawn: the sky's visible distance (`tiledCells`). */
  readonly reach: number;
  readonly scene: WaterScene;
  /** The `ShoreTexture`, loaded raw like the surface (depth-map path only; `undefined` otherwise). */
  readonly shore: Texture | undefined;
  /**
   * The `specularMaskTex`, raw; `undefined` when the block names none, which draws as white (`sky-water.md`, "texture-zero
   * upload audit"; the binary binds GL name 0 for a null handle, `bin:0x6088f8..0x60891f`).
   */
  readonly specularMask: Texture | undefined;
  /** Terrain square size passed to the original fluid (`bin:0x6296c0`, `0x60a7d0`). */
  readonly squareSize: number;
  /** The surface texture (`water2`, `lavapool`...), loaded raw: no colour-space conversion, not flipped (GL texture rows run top to bottom). */
  readonly surface: Texture;
};

/** The water parameters the shader reads. */
export type WaterParams = {
  readonly depthGradient: number;
  readonly distortGridScale: number;
  readonly distortMagnitude: number;
  readonly distortTime: number;
  readonly envMapIntensity: number;
  readonly flowAngle: number;
  readonly flowRate: number;
  readonly liquidType: string;
  readonly maxAlpha: number;
  readonly minAlpha: number;
  /** The mission object's name, for the mesh. */
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly shoreDepth: number;
  readonly specularColor: readonly [number, number, number, number];
  readonly specularPower: number;
  readonly surfaceOpacity: number;
  readonly surfaceParallax: number;
  readonly tessellationShore: number;
  readonly tessellationSurface: number;
  /** `UseDepthMask`: the depth-map path when set, the single-texture path when not. */
  readonly useDepthMap: boolean;
  readonly waveMagnitude: number;
};

/** Where the water gets its light, fog and distances from the sky and sun objects. */
export type WaterScene = {
  /** The one fog model (`world-fog.ts`): the water calls its `factor` instead of keeping a copy of the formula. */
  readonly fog: FogModel;
  /** The sun's travel direction in Torque axes. */
  readonly sunDirection: readonly [number, number, number];
};

/** One alpha map as a filtered single-channel texture, `v` growing with the row (Torque `y`). */
const alphaMap = (bytes: Uint8Array, repeat: boolean) => {
  const map = new DataTexture(
    bytes,
    DEPTH_MAP_RESOLUTION,
    DEPTH_MAP_RESOLUTION,
    RedFormat,
    UnsignedByteType
  );

  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.colorSpace = NoColorSpace;

  if (repeat) {
    // A block as wide as the terrain's period is drawn in the neighbouring periods too, at depth-map coordinates past 0..1
    // (`SetupVert` takes them from the vertex's position, `fluidQuadTree.cc:987`); the terrain repeats, so the map does.
    // `HYPOTHESIS`: the original's depth texture wraps (no clamp call is made on it in stock `waterBlock.cc`).
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
  }

  map.needsUpdate = true;

  return map;
};

/** The sequential-blend state of the passes: colour accumulated so far and what is left of what lies behind. */
type Blend = {
  readonly behind: Node<'float'>;
  readonly colour: Node<'vec3'>;
};

/** Applies `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` of one pass. */
const over = (
  state: Blend,
  colour: Node<'vec3'>,
  alpha: Node<'float'>
): Blend => ({
  behind: state.behind.mul(alpha.oneMinus()),
  colour: state.colour.mul(alpha.oneMinus()).add(colour.mul(alpha))
});

/** Creates the water mesh and its per-frame update. */
export const createWater = ({
  bedHeight,
  blocks,
  depthMaps,
  kind: kindOption,
  params,
  reach,
  scene,
  shore,
  specularMask,
  squareSize,
  surface
}: WaterOptions) => {
  const region = fluidRegion(params.position, params.scale);
  const kind: LiquidKind =
    kindOption ?? (isLavaLiquid(params.liquidType) ? 'lava' : 'water');
  // SetTerrain precedes SetInfo (`bin:0x6296c0`, `0x60a7d0`, `0x628d00`, `0x60a410`). The binary sets
  // step[1] to twice the mission square and step[4] to eight times it (`bin:0x60a682..0x60a6ca`).
  const step = squareSize * 2;
  const warpRange = step * 2;
  // The clock lives in a `Vector4` field: a double stored into a node's tagged `value` is a new heap number per frame (T-340).
  const secondsVector = new Vector4();
  const seconds = uniform(secondsVector).x;
  const drift = uniform(vec2(0, 0));
  const driftScratch: [number, number] = [0, 0];
  // Live knobs for the dev inspector: they start as the mission's values and change no pixel until moved.
  const flow = { angle: params.flowAngle, rate: params.flowRate };
  const waveHeight = uniform(params.waveMagnitude * WAVE_FACTOR);
  const look = lookOf(params);
  const wrapsPeriod =
    region.sizeX >= squareSize * 256 && region.sizeY >= squareSize * 256;
  // The single-texture path's surface alpha (`surfaceOpacity`, clamped; the depth-map path forces 1): a lever, no pixel moves until it does.
  const opacity = uniform(look.opacity);
  const depthTexture =
    depthMaps === undefined
      ? undefined
      : alphaMap(depthMaps.surface, wrapsPeriod);
  const shoreTexture =
    depthMaps === undefined
      ? undefined
      : alphaMap(depthMaps.shore, wrapsPeriod);
  const phase = seconds.div(params.distortTime);
  // Fluid space is the world plus 1024 on x and y; Torque y is the scene's -z.
  const worldX = positionWorld.x.add(FLUID_SPACE_OFFSET);
  const worldY = positionWorld.z.negate().add(FLUID_SPACE_OFFSET);
  const cosine = Math.cos(SECOND_LAYER_ROTATION);
  const sine = Math.sin(SECOND_LAYER_ROTATION);
  /** `glRotatef(30, 0, 0, 1)` on a texture coordinate. */
  const rotate = (uvNode: Node<'vec2'>) =>
    vec2(
      uvNode.x.mul(cosine).sub(uvNode.y.mul(sine)),
      uvNode.x.mul(sine).add(uvNode.y.mul(cosine))
    );

  let blend: Blend = {
    behind: float(1),
    colour: vec3(0, 0, 0)
  };

  // The passes' state after the surface textures and before the lighting passes (specular, environment) and the haze:
  // the Modern lava takes its melt from it (T-461 look fix: the white specular and environment passes over world_4's
  // lava read as blue-white specks once the cracks glowed).
  let surfaceBlend: Blend = blend;

  // Depth-map and tiling coordinates (`SetupVert`, `fluidQuadTree.cc:981-987`).
  const local = vec2(worldX.sub(region.x0), worldY.sub(region.y0)).div(
    vec2(region.sizeX, region.sizeY)
  );

  if (
    depthTexture !== undefined &&
    shoreTexture !== undefined &&
    shore !== undefined
  ) {
    const distortion = vec2(
      cos(worldX.mul(params.distortGridScale).add(phase)).mul(
        params.distortMagnitude
      ),
      sin(worldY.mul(params.distortGridScale).add(phase)).mul(
        params.distortMagnitude
      )
    );
    const surfaceUv = varying(
      local.mul(params.tessellationSurface).add(distortion)
    );
    const shoreUv = varying(
      local.mul(params.tessellationShore).add(distortion)
    );
    const depthAlpha = textureNode(depthTexture, local).r;
    const shoreAlpha = textureNode(shoreTexture, local).r;

    // Passes 1 and 2: the surface texture, the second rotated and drifting `parallax` times as far.
    blend = over(
      blend,
      textureNode(surface, surfaceUv.add(drift)).rgb,
      depthAlpha
    );
    blend = over(
      blend,
      textureNode(
        surface,
        rotate(surfaceUv.add(drift.mul(params.surfaceParallax)))
      ).rgb,
      depthAlpha
    );
    // Pass 3: the shore texture with the shore depth map.
    blend = over(blend, textureNode(shore, shoreUv.add(drift)).rgb, shoreAlpha);
    surfaceBlend = blend;

    // Passes 4 and 5 use over blending: the depth texture setup resets the global blend function to
    // `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` before each draw (`bin:0x60899e..0x608ad4`,
    // `bin:0x608c62..0x608d59`; stock `fluidRender.cc:488-499, 561-571`).
    // Pass 4: bin:0x607cf3-0x607d2b takes the half vector's Torque Z component, as in stock
    // fluidRender.cc:841. Fixed-function GL clamps the vertex colour before interpolation.
    const [sx, sy, sz] = scene.sunDirection;
    // Torque (x, y, z) is the scene's (x, z, -y).
    const specularColor = varying(
      vec4(
        ...waterSpecularVertex(
          [cameraPosition.x, cameraPosition.y, cameraPosition.z],
          [positionWorld.x, positionWorld.y, positionWorld.z],
          [float(sx), float(sz), float(-sy)],
          1,
          params.specularColor,
          params.specularPower,
          reflectionMath
        )
      )
    );
    // The specular mask is modulated into the vertex colour on texture unit 0, at `UV1` through `R(30) * S(0.2)`
    // (`bin:0x6089bb..0x6089f1`: `glRotatef(30)` then `glScalef(0.2)` on `UV1`, mask handle `[esi+0x128]`; `bin:0x608a7f` pass; stock `fluidRender.cc:462-474`). A null mask is GL name 0: white.
    const mask =
      specularMask === undefined
        ? undefined
        : textureNode(specularMask, rotate(surfaceUv.mul(SPECULAR_MASK_SCALE)));

    blend = over(
      blend,
      mask === undefined ? specularColor.rgb : specularColor.rgb.mul(mask.rgb),
      depthAlpha.mul(
        mask === undefined ? specularColor.a : specularColor.a.mul(mask.a)
      )
    );

    // Pass 5: both maps bind texture 0. The incomplete fixed-function unit passes the primary colour through
    // (`sky-water.md`, texture-zero upload audit). The vertex alpha is `swing * intensity`.
    if (look.environmentPass) {
      const environment = varying(
        vec4(
          ...waterEnvironmentVertex(
            worldX,
            worldY,
            phase,
            params.envMapIntensity,
            reflectionMath
          )
        )
      );

      blend = over(blend, vec3(1, 1, 1), environment.a.mul(depthAlpha));
    }
  } else {
    // The single-texture path (`bin:0x608ee7..0x6092a0`, stock `fluidRender.cc:632-780`): `GL_OBJECT_LINEAR` texgen of the
    // fluid-space position at 1/48 per unit, the texture drawn twice with the colour alpha `surfaceOpacity`, the second
    // time through `T(drift) * R(30) * T(drift * parallax)`. No depth map: the alpha is the opacity everywhere.
    const position = vec2(worldX, worldY).mul(TEXGEN_SCALE);
    const surfaceLayer = textureNode(surface, position.add(drift));
    const second = drift.add(
      rotate(position.add(drift.mul(params.surfaceParallax)))
    );

    blend = over(blend, surfaceLayer.rgb, opacity);
    blend = over(blend, textureNode(surface, second).rgb, opacity);
    surfaceBlend = blend;
    // The environment pass of this path is `GL_SRC_ALPHA, GL_ONE` with alpha `envMapIntensity` (`bin:0x609190`): every
    // mission's single-texture block sets the intensity to 0 (`water-liquid.test.ts`), so it adds nothing and is not built.
  }

  // Pass 6: fog, from the one fog model the scene's `fogNode` also uses (`world-fog.ts`). The haze is
  // `SceneState::getHazeAndFog` (`sceneState.cc:934`): 0 up to the fog distance, 1 past the visible distance, and a
  // parabola between; the fog volume's percentage is 0 in world_1, so its bands add nothing. The original evaluates it
  // per vertex of its 8-square blocks (corners and centre) and interpolates (`world-fog-water.ts`, `bin:0x608e5b-0x608e90`),
  // which `waterBlockHazeNode` reproduces. The blend stays in the encoded domain, so the model's encoded colour is used.
  // T-517 Part H: the passes before the haze, which the Modern liquid surfaces fog themselves with the original's haze.
  const beforeHaze = blend;
  const haze = waterBlockHazeNode({
    /** The one fog model's whole haze for a vertex's distance and its height above the eye (`sFogZ = surfaceZ - eyeZ`). */
    haze: (distance, deltaZ) => scene.fog.hazeAndFog(distance, deltaZ),
    origin: [region.x0 - FLUID_SPACE_OFFSET, region.y0 - FLUID_SPACE_OFFSET],
    squareSize: squareSize,
    surfaceZ: region.surfaceZ
  });

  blend = over(blend, scene.fog.colorEncodedNode, haze);

  // What the passes leave over the framebuffer is `behind`; the water itself covers `1 - behind` with its mean colour.
  const coverage = blend.behind.oneMinus();
  const encoded = blend.colour.div(max(coverage, 0.0001)).clamp(0, 1);
  // The declaration types `sRGBTransferEOTF` as `Node`; its JSDoc and body are vec3 in, vec3 out.
  const decoded = sRGBTransferEOTF(encoded) as Node<'vec3'>;
  const premultiplied = decoded.mul(coverage);
  const material = new MeshBasicNodeMaterial();
  // The Classic colour node: kept, so a level going back to `classic` puts this very node back (T-459).
  const classicColour = vec4(premultiplied, coverage);

  material.colorNode = classicColour;
  /** The fog colour in linear light, for the Modern hooks' re-fog (T-461). */
  const fogLinear = sRGBTransferEOTF(
    scene.fog.colorEncodedNode
  ) as Node<'vec3'>;
  // The colour is already multiplied by the coverage: `ONE, ONE_MINUS_SRC_ALPHA` puts what is behind at `1 - coverage`.
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneMinusSrcAlphaFactor;
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  // T-455: under the Modern fog the surface is fogged per fragment by the layers (its pass-6 haze then reads 0).
  markModernFog(material, 'fog');
  material.toneMapped = false;
  // Waves: `Z = surfaceZ + (sin(0.05 X + t) + sin(0.05 Y + t)) * waveMagnitude / 4` (`fluidQuadTree.cc:840`).
  const vertexX = positionLocal.x.add(FLUID_SPACE_OFFSET);
  const vertexY = positionLocal.z.negate().add(FLUID_SPACE_OFFSET);

  // Near the eye the surface is flattened so it never cuts the camera glass (`SetupVert`, `fluidQuadTree.cc:845-887`): within
  // `m_Step[2]` of the eye (3D distance to the flat surface point) a vertex that would cross the eye's height by a quarter
  // metre is held there, fully within `m_Step[1]`, blended between. `eyeAbove` is `m_Eye.Z > sSurfaceAtEye`.
  const eyeAbove = uniform(1);
  /**
   * The Modern reflection over the Classic colour (T-459, reflections.md "What the water shader gets"): Schlick's Fresnel
   * at the hook's F0 for the flat surface's up normal, times the level's radiance along the mirrored view, added in the
   * linear domain where the water covers, faded by the Classic haze like the passes (0 under the Modern fog, which fogs
   * the whole output), and only while the eye is above the surface.
   */
  const withReflection = (hook: LiquidReflection) => {
    const toEye = cameraPosition.sub(positionWorld).normalize();
    const reflected = vec3(toEye.x.negate(), toEye.y, toEye.z.negate());
    const cosTheta = toEye.y.max(0);
    const fresnel = hook.fresnelF0.add(
      hook.fresnelF0.oneMinus().mul(cosTheta.oneMinus().pow(5))
    );
    const added = hook
      .radiance(reflected, hook.roughness)
      .mul(fresnel.mul(haze.oneMinus()).mul(coverage).mul(eyeAbove));

    return vec4(premultiplied.add(added), coverage);
  };
  const waveZ = positionLocal.y.add(
    sin(vertexX.mul(WAVE_FREQUENCY).add(seconds))
      .add(sin(vertexY.mul(WAVE_FREQUENCY).add(seconds)))
      .mul(waveHeight)
  );
  const eyeDistance = length(
    vec3(positionLocal.x, region.surfaceZ, positionLocal.z).sub(cameraPosition)
  );
  const warpZ = cameraPosition.y.add(
    select(eyeAbove.greaterThan(0.5), float(-WARP_MARGIN), float(WARP_MARGIN))
  );
  const crosses = select(
    eyeAbove.greaterThan(0.5),
    waveZ.greaterThan(warpZ),
    waveZ.lessThan(warpZ)
  );
  const warpFactor = select(
    eyeDistance.lessThan(step),
    float(1),
    eyeDistance.negate().add(warpRange).div(step).clamp(0, 1)
  );
  const warped = waveZ.mul(warpFactor.oneMinus()).add(warpZ.mul(warpFactor));

  // The Classic position node: kept, so clearing the Modern liquid hook puts this very node back (T-461).
  const classicPosition = vec3(
    positionLocal.x,
    select(crosses.and(eyeDistance.lessThan(warpRange)), warped, waveZ),
    positionLocal.z
  );

  material.positionNode = classicPosition;

  /**
   * The original's pass 6 at a flat scene point (T-517 Part H, water.md "The liquid surface keeps the original's haze"):
   * the haze from the never-held copy of the fog model, blended over the passes before it in the encoded domain as the
   * Classic material does, so a Modern surface is fogged as the original fogs it whatever the Volumetrics level.
   */
  const ownHaze = (point: Node<'vec2'>) => {
    const pointHaze = waterBlockHazeNode({
      /** The haze of the fog model copy Modern never zeroes. */
      haze: (distance, deltaZ) => scene.fog.liquidHazeAndFog(distance, deltaZ),
      origin: [region.x0 - FLUID_SPACE_OFFSET, region.y0 - FLUID_SPACE_OFFSET],
      position: point,
      squareSize: squareSize,
      surfaceZ: region.surfaceZ
    });
    const hazed = over(beforeHaze, scene.fog.colorEncodedNode, pointHaze);
    const hazedCoverage = hazed.behind.oneMinus();
    const hazedDecoded = sRGBTransferEOTF(
      hazed.colour.div(max(hazedCoverage, 0.0001)).clamp(0, 1)
    ) as Node<'vec3'>;

    return {
      coverage: hazedCoverage,
      haze: pointHaze,
      premultiplied: hazedDecoded.mul(hazedCoverage)
    };
  };
  /** What a Modern liquid hook builds on (T-461, water.md section 7). */
  const classicNodes: LiquidClassicNodes = {
    coverage,
    eyeAbove,
    fogLinear,
    haze,
    ownHaze,
    position: classicPosition,
    premultiplied,
    surface: sRGBTransferEOTF(
      surfaceBlend.colour
        .div(max(surfaceBlend.behind.oneMinus(), 0.0001))
        .clamp(0, 1)
    ) as Node<'vec3'>
  };
  let reflectionHook: LiquidReflection | undefined;
  let liquidHook: LiquidHook | undefined;

  /**
   * Puts the nodes of the hooks set now on the material: the Modern liquid's (with the reflection inside it), else the
   * Classic colour with the reflection added, else the Classic nodes exactly (the same objects, so the Classic program and
   * cache key do not change).
   */
  // spec: docs/modern-rendering/water.md#7-material-hooks-on-the-classic-water-material
  const applyHooks = () => {
    const colour =
      liquidHook === undefined
        ? reflectionHook === undefined
          ? classicColour
          : withReflection(reflectionHook)
        : liquidHook.colour(classicNodes, reflectionHook);
    const position = liquidHook?.position?.(classicNodes) ?? classicPosition;
    const emissive = liquidHook?.emissive?.(classicNodes);
    // r187 `NodeMaterial.setupLighting` adds `emissiveNode` for every node material; the basic material's type omits it.
    const emissiveView = material as unknown as {
      emissiveNode?: Node | undefined;
    };
    const nextGeometry = liquidHook?.geometry ?? geometry;

    if (mesh.geometry !== nextGeometry) {
      mesh.geometry = nextGeometry;
      mesh.frustumCulled = liquidHook?.geometry === undefined;
    }

    // T-517 Part H: a Modern liquid fogs itself with the original's haze (`ownHaze`), so the layer fog leaves it as is.
    markModernFog(material, liquidHook === undefined ? 'fog' : 'own-haze');

    if (
      colour !== material.colorNode ||
      position !== material.positionNode ||
      emissive !== emissiveView.emissiveNode
    ) {
      material.colorNode = colour;
      material.positionNode = position;
      emissiveView.emissiveNode = emissive;
      material.needsUpdate = true;
    }
  };

  // The block in scene coordinates: Torque x, y, z at (x, z, -y), baked into the geometry so local equals world. The grid
  // holds the accepted blocks of the nine terrain periods around the eye, cut to the visible distance (`tiledCells`); a
  // cell is two squares across and the original alternates its diagonals (`bin:0x6058e0`, index table 0x904d20).
  const tiles = tiledCells(blocks, squareSize, reach);
  const columns = tiles.cells.length === 0 ? 0 : tiles.maxX - tiles.minX + 1;
  const rows = tiles.cells.length === 0 ? 0 : tiles.maxY - tiles.minY + 1;
  const stride = columns + 1;
  const positions = new Float32Array((columns + 1) * (rows + 1) * 3);

  for (let iy = 0; iy <= rows; iy += 1) {
    for (let ix = 0; ix <= columns; ix += 1) {
      const at = (iy * stride + ix) * 3;

      // Fluid space to the world (minus 1024), then Torque `(x, y)` to the scene's `(x, -y)`.
      positions[at] =
        tiles.x0 + (tiles.minX + ix) * tiles.step - FLUID_SPACE_OFFSET;
      positions[at + 1] = region.surfaceZ;
      positions[at + 2] = -(
        tiles.y0 +
        (tiles.minY + iy) * tiles.step -
        FLUID_SPACE_OFFSET
      );
    }
  }

  const indices = new Uint32Array((tiles.cells.length / 2) * 6);

  for (let cell = 0; cell < tiles.cells.length / 2; cell += 1) {
    const gx = tiles.cells[cell * 2] ?? 0;
    const gy = tiles.cells[cell * 2 + 1] ?? 0;
    const ix = gx - tiles.minX;
    const iy = gy - tiles.minY;
    // Corners, Torque y up: top left, bottom left, bottom right, top right (counter-clockwise seen from above).
    const topLeft = (iy + 1) * stride + ix;
    const bottomLeft = iy * stride + ix;
    const bottomRight = bottomLeft + 1;
    const topRight = topLeft + 1;
    const at = cell * 6;

    if (((gx + gy) & 1) === 0) {
      indices.set(
        [topLeft, bottomLeft, topRight, bottomLeft, bottomRight, topRight],
        at
      );
    } else {
      indices.set(
        [topLeft, bottomLeft, bottomRight, topLeft, bottomRight, topRight],
        at
      );
    }
  }

  const geometry = new BufferGeometry();

  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  const mesh = new Mesh(geometry, material);

  mesh.name = `water:${params.name}`;

  const eyeTest = createEyeTest({
    /** `IsFluidAtXY`: the eye's fluid-space point is in an accepted block, in any period (`water-mask.ts`). */
    accepts: (x: number, y: number) =>
      acceptsFluidSpace(blocks, squareSize, x, y),
    position: params.position,
    scale: params.scale,
    waveFactor: params.waveMagnitude * WAVE_FACTOR
  });
  /** The animation clock in seconds, a field: a captured `let` double is a heap number per write (T-340). */
  const time = { seconds: 0 };
  let eyeSubmerged = false;

  return {
    /** Whether this block draws the depth-map passes (`UseDepthMask 1`). */
    depthMapPasses: look.depthMapPasses,
    /** Releases the geometry, materials and depth textures; the surface, shore and mask textures belong to the caller. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
      depthTexture?.dispose();
      shoreTexture?.dispose();
    },
    /** The camera filter an eye in this block's liquid gets (`water-liquid.ts`, `GameRenderFilters`). */
    filter: look.filter,
    /** The surface drift, `FlowRate` and `FlowAngle`; the inspector may change them. */
    flow,
    /** Whether the last eye placed is submerged (the camera filter shows while it is: `underwater-filter.ts`). */
    isEyeSubmerged: () => eyeSubmerged,
    /** The Modern liquid hook's surface (T-461): `setLiquid( undefined )` is the Classic material exactly. */
    liquid: {
      bedHeight,
      distortGridScale: params.distortGridScale,
      flow,
      kind,
      name: params.name,
      region: {
        sizeX: region.sizeX,
        sizeY: region.sizeY,
        x0: region.x0,
        y0: region.y0
      },
      /** Puts the hook's nodes on the material, or the Classic ones back. */
      setLiquid: (hook: LiquidHook | undefined) => {
        if (hook === liquidHook) return;
        liquidHook = hook;
        applyHooks();
      },
      shoreDepth: params.shoreDepth,
      surfaceY: region.surfaceZ,
      waveAmplitude: 2 * Math.abs(params.waveMagnitude * WAVE_FACTOR),
      wrapsPeriod
    } satisfies LiquidSurface,
    mesh,
    /** The surface alpha of the single-texture path (`surfaceOpacity`), a uniform the inspector may change. */
    opacity,
    /** The reflection hook's surface (T-459): `setReflection( undefined )` is the Classic material exactly. */
    reflection: {
      height: region.surfaceZ,
      name: params.name,
      object: mesh,
      reflects: liquidReflects(params.liquidType),
      /** Puts the hook's colour node on the material, or the Classic one back. */
      setReflection: (hook: LiquidReflection | undefined) => {
        if (hook === reflectionHook) return;
        reflectionHook = hook;
        applyHooks();
      }
    } satisfies ReflectiveSurface,
    /**
     * Places the eye (scene coordinates): `EyeSubmerged` (`fluidQuadTree.cc:184`) picks the surface's face (`fluidRender.cc:133`),
     * the surface near the eye is flattened to the side it is on, and the camera filter shows while submerged. Returns whether
     * the eye is submerged.
     */
    setEye: (eye: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }) => {
      // Torque `(x, y, z)` is scene `(x, z, -y)`. The eye comes as an object: three double arguments would be boxed (T-340).
      const submerged = eyeTest.place(eye, time);

      eyeAbove.value = eyeTest.eyeAbove() ? 1 : 0;
      if (submerged !== eyeSubmerged) {
        material.side = submerged ? BackSide : FrontSide;
      }
      eyeSubmerged = submerged;

      return submerged;
    },
    /** Advances the animation clock: waves, the distortion and the surface drift (`FlowRate` times seconds). */
    update: (clock: { readonly seconds: number }) => {
      time.seconds = clock.seconds;
      secondsVector.x = clock.seconds;
      // The depth-map path drifts along `FlowAngle` at `FlowRate`; the single-texture path has its own fixed drift
      // (`water-liquid.ts`, `bin:0x607e92..0x607f4e`).
      if (look.depthMapPasses) {
        flowDriftOf(flow, clock, driftScratch);
      } else {
        baseDriftOf(clock, driftScratch);
      }

      // Field stores: `set(a, b)` is a call that boxes its doubles when not inlined (T-340).
      drift.value.x = driftScratch[0];
      drift.value.y = driftScratch[1];
    },
    /** The wave height factor (`waveMagnitude / 4`), a uniform the inspector may change. */
    waveHeight
  };
};
