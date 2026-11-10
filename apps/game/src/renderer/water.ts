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
  PlaneGeometry,
  RedFormat,
  type Texture,
  UnsignedByteType
} from 'three/webgpu';

import type { FogModel } from './world-fog.ts';

import { DEPTH_MAP_RESOLUTION, fluidRegion } from './water-depth.ts';
import { createEyeTest, WARP_MARGIN } from './water-eye.ts';
import {
  type ReflectionMath,
  waterEnvironmentVertex,
  waterSpecularVertex
} from './water-reflection.ts';
import { FLUID_SPACE_OFFSET } from './world-environment.ts';
import { waterBlockHazeNode } from './world-fog-water.ts';

/** `m_WaveFactor = m_WaveAmplitude * 0.25` (`fluidSupport.cc:433`). */
const WAVE_FACTOR = 0.25;
/** The wave's spatial frequency (`fluidQuadTree.cc:840`: `X * 0.05`). */
const WAVE_FREQUENCY = 0.05;
/** The second surface layer is rotated this much (`fluidRender.cc:201`: `glRotatef(30...)`). */
const SECOND_LAYER_ROTATION = (30 * Math.PI) / 180;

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
  readonly depthMaps: {
    readonly shore: Uint8Array;
    /** Terrain square size passed to the original fluid (`bin:0x6296c0`, `0x60a7d0`). */
    readonly squareSize: number;
    readonly surface: Uint8Array;
  };
  readonly params: WaterParams;
  readonly scene: WaterScene;
  /** `water2`, loaded raw: no colour-space conversion, not flipped (GL texture rows run top to bottom). */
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
  readonly maxAlpha: number;
  readonly minAlpha: number;
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  readonly shoreDepth: number;
  readonly specularColor: readonly [number, number, number, number];
  readonly specularPower: number;
  readonly surfaceParallax: number;
  readonly tessellationShore: number;
  readonly tessellationSurface: number;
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
const alphaMap = (bytes: Uint8Array) => {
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
  depthMaps,
  params,
  scene,
  surface
}: WaterOptions) => {
  const region = fluidRegion(params.position, params.scale);
  // SetTerrain precedes SetInfo (`bin:0x6296c0`, `0x60a7d0`, `0x628d00`, `0x60a410`). The binary sets
  // step[1] to twice the mission square and step[4] to eight times it (`bin:0x60a682..0x60a6ca`).
  const step = depthMaps.squareSize * 2;
  const warpRange = step * 2;
  const seconds = uniform(0);
  const drift = uniform(vec2(0, 0));
  // Live knobs for the dev inspector: they start as the mission's values and change no pixel until moved.
  const flow = { angle: params.flowAngle, rate: params.flowRate };
  const waveHeight = uniform(params.waveMagnitude * WAVE_FACTOR);
  const depthTexture = alphaMap(depthMaps.surface);
  const shoreTexture = alphaMap(depthMaps.shore);
  const phase = seconds.div(params.distortTime);
  // Fluid space is the world plus 1024 on x and y; Torque y is the scene's -z.
  const worldX = positionWorld.x.add(FLUID_SPACE_OFFSET);
  const worldY = positionWorld.z.negate().add(FLUID_SPACE_OFFSET);
  // Depth-map and tiling coordinates (`SetupVert`, `fluidQuadTree.cc:981-987`).
  const local = vec2(worldX.sub(region.x0), worldY.sub(region.y0)).div(
    vec2(region.sizeX, region.sizeY)
  );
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
  const shoreUv = varying(local.mul(params.tessellationShore).add(distortion));
  const cosine = Math.cos(SECOND_LAYER_ROTATION);
  const sine = Math.sin(SECOND_LAYER_ROTATION);
  /** `glRotatef(30, 0, 0, 1)` on a texture coordinate. */
  const rotate = (uvNode: Node<'vec2'>) =>
    vec2(
      uvNode.x.mul(cosine).sub(uvNode.y.mul(sine)),
      uvNode.x.mul(sine).add(uvNode.y.mul(cosine))
    );
  const depthAlpha = textureNode(depthTexture, local).r;
  const shoreAlpha = textureNode(shoreTexture, local).r;

  // Passes 1 and 2: the surface texture, the second rotated and drifting `parallax` times as far.
  let blend: Blend = {
    behind: float(1),
    colour: vec3(0, 0, 0)
  };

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
  blend = over(blend, textureNode(surface, shoreUv.add(drift)).rgb, shoreAlpha);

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

  blend = over(blend, specularColor.rgb, depthAlpha.mul(specularColor.a));

  // Pass 5: both maps bind texture 0. The incomplete fixed-function unit passes the primary colour through
  // (`sky-water.md`, texture-zero upload audit). The vertex alpha is `swing * intensity`.
  if (params.envMapIntensity > 0) {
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

  // Pass 6: fog, from the one fog model the scene's `fogNode` also uses (`world-fog.ts`). The haze is
  // `SceneState::getHazeAndFog` (`sceneState.cc:934`): 0 up to the fog distance, 1 past the visible distance, and a
  // parabola between; the fog volume's percentage is 0 in world_1, so its bands add nothing. The original evaluates it
  // per vertex of its 8-square blocks (corners and centre) and interpolates (`world-fog-water.ts`, `bin:0x608e5b-0x608e90`),
  // which `waterBlockHazeNode` reproduces. The blend stays in the encoded domain, so the model's encoded colour is used.
  const haze = waterBlockHazeNode({
    /** The one fog model's haze of a distance. */
    haze: (distance) => scene.fog.factor(distance),
    origin: [region.x0 - FLUID_SPACE_OFFSET, region.y0 - FLUID_SPACE_OFFSET],
    squareSize: depthMaps.squareSize,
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

  material.colorNode = vec4(premultiplied, coverage);
  // The colour is already multiplied by the coverage: `ONE, ONE_MINUS_SRC_ALPHA` puts what is behind at `1 - coverage`.
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = OneFactor;
  material.blendDstAlpha = OneMinusSrcAlphaFactor;
  material.transparent = true;
  material.depthWrite = false;
  material.fog = false;
  material.toneMapped = false;
  // Waves: `Z = surfaceZ + (sin(0.05 X + t) + sin(0.05 Y + t)) * waveMagnitude / 4` (`fluidQuadTree.cc:840`).
  const vertexX = positionLocal.x.add(FLUID_SPACE_OFFSET);
  const vertexY = positionLocal.z.negate().add(FLUID_SPACE_OFFSET);

  // Near the eye the surface is flattened so it never cuts the camera glass (`SetupVert`, `fluidQuadTree.cc:845-887`): within
  // `m_Step[2]` of the eye (3D distance to the flat surface point) a vertex that would cross the eye's height by a quarter
  // metre is held there, fully within `m_Step[1]`, blended between. `eyeAbove` is `m_Eye.Z > sSurfaceAtEye`.
  const eyeAbove = uniform(1);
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

  material.positionNode = vec3(
    positionLocal.x,
    select(crosses.and(eyeDistance.lessThan(warpRange)), warped, waveZ),
    positionLocal.z
  );

  // The block in scene coordinates: Torque x, y, z at (x, z, -y), baked into the geometry so local equals world.
  const segmentsX = region.sizeX / step;
  const segmentsY = region.sizeY / step;
  const geometry = new PlaneGeometry(
    region.sizeX,
    region.sizeY,
    segmentsX,
    segmentsY
  )
    .rotateX(-Math.PI / 2)
    .translate(
      params.position[0] + region.sizeX / 2,
      region.surfaceZ,
      -(params.position[1] + region.sizeY / 2)
    );
  // High-detail fluid blocks alternate triangle diagonals (`bin:0x6058e0`, index table 0x904d20).
  // PlaneGeometry rows run opposite to Torque Y; every block has four cells per edge.
  const indices: number[] = [];
  for (let row = 0; row < segmentsY; row += 1) {
    for (let column = 0; column < segmentsX; column += 1) {
      const a = column + row * (segmentsX + 1);
      const b = a + segmentsX + 1;
      const c = b + 1;
      const d = a + 1;
      const torqueRow = segmentsY - 1 - row;

      if ((column + torqueRow) % 2 === 0) {
        indices.push(a, b, d, b, c, d);
      } else {
        indices.push(a, b, c, a, c, d);
      }
    }
  }
  geometry.setIndex(indices);
  const mesh = new Mesh(geometry, material);

  mesh.name = 'water:River';

  const eyeTest = createEyeTest({
    position: params.position,
    scale: params.scale,
    waveFactor: params.waveMagnitude * WAVE_FACTOR
  });
  let clock = 0;
  let eyeSubmerged = false;

  return {
    /** Releases the geometry, materials and depth textures; the surface texture belongs to the caller. */
    dispose: () => {
      geometry.dispose();
      material.dispose();
      depthTexture.dispose();
      shoreTexture.dispose();
    },
    /** The surface drift, `FlowRate` and `FlowAngle`; the inspector may change them. */
    flow,
    /** Whether the last eye placed is submerged (the camera filter shows while it is: `underwater-filter.ts`). */
    isEyeSubmerged: () => eyeSubmerged,
    mesh,
    /**
     * Places the eye (scene coordinates): `EyeSubmerged` (`fluidQuadTree.cc:184`) picks the surface's face (`fluidRender.cc:133`),
     * the surface near the eye is flattened to the side it is on, and the camera filter shows while submerged. Returns whether
     * the eye is submerged.
     */
    setEye: (x: number, y: number, z: number) => {
      // Torque `(x, y, z)` is scene `(x, z, -y)`.
      const submerged = eyeTest.submerged(x, -z, y, clock);

      eyeAbove.value = y > eyeTest.heightAt(x, -z, clock) ? 1 : 0;
      if (submerged !== eyeSubmerged) {
        material.side = submerged ? BackSide : FrontSide;
      }
      eyeSubmerged = submerged;

      return submerged;
    },
    /** Advances the animation clock: waves, the distortion and the surface drift (`FlowRate` times seconds). */
    update: (clockSeconds: number) => {
      clock = clockSeconds;
      const angle = (flow.angle * Math.PI) / 180;

      seconds.value = clockSeconds;
      drift.value.set(
        flow.rate * clockSeconds * Math.cos(angle),
        flow.rate * clockSeconds * Math.sin(angle)
      );
    },
    /** The wave height factor (`waveMagnitude / 4`), a uniform the inspector may change. */
    waveHeight
  };
};
