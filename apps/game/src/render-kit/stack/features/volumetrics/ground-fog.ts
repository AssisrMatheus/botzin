// Low-lying ground fog ("floor fog") on WebGPU/TSL (T-541): a single-draw displaced grid sheet snapped around the
// camera on opt-in maps (swamp) at Volumetrics quality `medium`, `high` and `ultra`. Uses the map's terrain heightfield
// and water dry-margin texture, slow coverage patches, morphing noise hills drifting with the mission wind, fake-volume
// view-ray thickness against the pre-pass scene depth with top-to-base density ramp, soft ground/water/camera fades, and
// an optional GPU ping-pong compute disturbance trail driven by bot render positions (`high` and `ultra`).
// spec: docs/modern-rendering/fog.md#ground-fog
import {
  abs,
  cameraFar,
  cameraNear,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  Fn,
  fract,
  globalId,
  If,
  ivec2,
  length,
  Loop,
  max,
  min,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  positionGeometry,
  positionView,
  positionWorld,
  Return,
  screenUV,
  select,
  smoothstep,
  texture,
  textureStore,
  transformNormalToView,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  type Camera,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DataUtils,
  FrontSide,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshLambertNodeMaterial,
  type Node,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  type Scene,
  StorageTexture,
  type TextureNode,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer
} from 'three/webgpu';

import type { LayerFogUniforms } from '../../world-fog-layers-node.ts';

import {
  buildTranslucentTree,
  type TranslucentTree
} from '../../../effects/translucent-order.ts';
import { TERRAIN_BLOCK_SQUARES } from '../../../world/world-environment.ts';
import { activeLook, type GroundFogLook } from '../../modern-look.ts';
import {
  buildTerrainHeightDryField,
  BURST_SECONDS,
  DISTURBANCE_SIZE,
  DISTURBER_STRIDE,
  generateSeamlessNoise,
  GROUND_FOG_GRID_RES,
  groundFogRenderOrder,
  type GroundFogTerrain,
  type GroundFogTuning,
  IMPACT_HEIGHT,
  LANDING_HEIGHT,
  LANDING_MIN_SPEED,
  landingBurstRadius,
  MAX_BRUSHES,
  MAX_BURSTS,
  MAX_DISTURBERS,
  NOISE_TEX_SIZE,
  snapGridCell
} from './ground-fog-params.ts';

/** 8-compass directions for draping the fog sheet smoothly over terrain ledges. */
const DRAPE_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7071, 0.7071],
  [-0.7071, 0.7071],
  [0.7071, -0.7071],
  [-0.7071, -0.7071]
];

/** Maximum delta-time (s) fed to the disturbance simulation per frame. */
/** A brush moving further than this in one step (sheet UV) teleported: its trail restarts. */
const MAX_BRUSH_STEP_UV = 0.08;

/** Height (m) above the ground at which a mover no longer stirs the fog, and the fade below it. */
const BRUSH_CEILING = 3;
/** The fade (m) under `BRUSH_CEILING`. */
const BRUSH_CEILING_FADE = 1.5;

/** Raw Torque terrain heights are 11.5 fixed point (`fixedToFloat`, `terrData.h`). */
const HEIGHT_SCALE = 0.03125;

/** Mask of a terrain block's square index (the block repeats). */
const TERRAIN_SIDE_MASK = TERRAIN_BLOCK_SQUARES - 1;

/** A burst's outward push, in units of the walking push speed. */
const BURST_PUSH = 2;

const MAX_SIM_DT = 0.05;

/** Velocity damping rate (1/s) in the disturbance fluid simulation. */
const VELOCITY_DAMPING = 2.8;

/** Diffusion blend factor in the semi-Lagrangian advection step. */
const SIM_DIFFUSION = 0.2;

/** Velocity injection rate (1/s) for bot brushes. */
const SIM_INJECT_RATE = 6;

/** Fraction of bot velocity dragged into the fog flow. */
const SIM_DRAG = 0.5;

/** Maximum outward push speed (m/s) from a moving bot. */
const SIM_PUSH_SPEED = 0.55;

/** Clock and wind snapshot read once per frame (reuses `pipeline.skyFrame`). */
export type GroundFogClock = Readonly<{
  seconds: number;
  windSpeed: number;
  windX: number;
  windY: number;
}>;

/** What the ground fog feature reads from the volumetrics host. */
export type GroundFogContext = Readonly<{
  camera: Camera;
  /** The tier's multiplier over the map look's density (`fog.groundFogDensity`). */
  density: number;
  /** Whether to allocate and run the GPU ping-pong disturbance simulation (`high` and `ultra`). */
  disturbance: boolean;
  /** The Modern fog's layer uniforms, used to match the scene's storm/ambient fog colour. */
  fog: LayerFogUniforms;
  /** Pre-pass depth texture node (`prePassDepth`), or `undefined` if no pre-pass is mounted. */
  prePassDepth: TextureNode | undefined;
  renderer: WebGPURenderer;
  scene: Scene;
}>;

/** Allocates the persistent 256×256 half-float RG terrain+dry-margin texture, initialized to empty. */
const createTerrainHeightTex = () => {
  const count = TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES;
  const half = new Uint16Array(count * 2);
  const emptyH = DataUtils.toHalfFloat(-1e4);
  const emptyDry = DataUtils.toHalfFloat(-100);

  for (let i = 0; i < count; i += 1) {
    half[i * 2] = emptyH;
    half[i * 2 + 1] = emptyDry;
  }

  const tex = new DataTexture(
    half,
    TERRAIN_BLOCK_SQUARES,
    TERRAIN_BLOCK_SQUARES,
    RGFormat,
    HalfFloatType
  );

  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  return { half, tex };
};

/** Writes a map's terrain heightfield and water dry-margin in place into the persistent half-float texture. */
const writeTerrainHeightTex = (
  half: Uint16Array,
  tex: DataTexture,
  terrain: GroundFogTerrain | undefined
) => {
  if (terrain === undefined) {
    const emptyH = DataUtils.toHalfFloat(-1e4);
    const emptyDry = DataUtils.toHalfFloat(-100);
    const count = TERRAIN_BLOCK_SQUARES * TERRAIN_BLOCK_SQUARES;

    for (let i = 0; i < count; i += 1) {
      half[i * 2] = emptyH;
      half[i * 2 + 1] = emptyDry;
    }
    tex.needsUpdate = true;
    return;
  }

  const field = buildTerrainHeightDryField(terrain);

  for (let i = 0; i < field.length; i += 1) {
    half[i] = DataUtils.toHalfFloat(field[i] ?? 0);
  }
  tex.needsUpdate = true;
};

/** Builds the deterministic 256×256 seamless 2D noise texture for fog hills, coverage and wisps. */
const createNoiseTexture = () => {
  const tex = new DataTexture(
    generateSeamlessNoise(NOISE_TEX_SIZE),
    NOISE_TEX_SIZE,
    NOISE_TEX_SIZE,
    RedFormat,
    UnsignedByteType
  );

  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;

  return tex;
};

/** Creates one half-float RGBA storage texture for the GPU disturbance ping-pong simulation. */
const createDisturbanceTex = () => {
  const tex = new StorageTexture(DISTURBANCE_SIZE, DISTURBANCE_SIZE);

  tex.type = HalfFloatType;
  tex.format = RGBAFormat;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.generateMipmaps = false;

  return tex;
};

/**
 * Creates the low-lying ground fog sheet (one draw call) and, when `context.disturbance` is true, its GPU ping-pong
 * compute disturbance simulation. Nothing allocates per frame; `dispose()` releases every GPU resource and removes the
 * mesh from the scene.
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const createGroundFog = (
  context: GroundFogContext,
  tuning: Readonly<GroundFogTuning>
) => {
  const { camera, fog, prePassDepth, renderer, scene } = context;
  const hasDisturbance = context.disturbance;

  const noiseTex = createNoiseTexture();
  // Persistent 256×256 texture updated in place so every `texture(terrainTex, ...)` node always reads live heights.
  const { half: terrainHalf, tex: terrainTex } = createTerrainHeightTex();
  const terrainTexNode = texture(terrainTex);

  // Terrain mapping: Torque (x, y) -> terrain UV, where scene (wx, wz) is Torque (wx, -wz).
  const uTerrainOrigin = uniform(new Vector2(-1024, -1024));
  const uTerrainInvSquare = uniform(1 / 8);
  const uTerrainInvSide = uniform(1 / TERRAIN_BLOCK_SQUARES);

  // Fog sheet uniforms (updated in place once per frame, zero allocation).
  const uOriginXZ = uniform(new Vector2(0, 0));
  const uFocusXZ = uniform(new Vector2(0, 0));
  const uFogSize = uniform(tuning.radius * 2);
  const uRadius = uniform(tuning.radius);
  const uEdgeSoftness = uniform(tuning.edgeSoftness);
  const uFogHeight = uniform(1.8);
  const uDensity = uniform(0.95);
  const uLighting = uniform(0.72);
  const uGroundSoftness = uniform(tuning.groundSoftness);
  const uWaterFade = uniform(tuning.waterFade);
  const uCameraFade = uniform(tuning.cameraFade);
  const uHillScale = uniform(0.038);
  const uWind = uniform(new Vector2(0.02, 0.01));
  const uMorphSpeed = uniform(tuning.morphSpeed);
  const uCoverageScale = uniform(0.014);
  const uCoverageDrift = uniform(new Vector2(0.005, 0.003));
  const uCoverageCutoff = uniform(0.22);
  const uCoverageSoftness = uniform(0.45);
  const uLedgeDrape = uniform(tuning.ledgeDrape);
  const uDetailStrength = uniform(tuning.detailStrength);
  const uDetailScale = uniform(tuning.detailScale);
  const uDetailCycle = uniform(tuning.detailCycle);
  const uWakeLift = uniform(tuning.wakeLift);
  const uStreak = uniform(tuning.streak);
  const uFogColour = uniform(new Color(0.35, 0.37, 0.44));
  const uTime = uniform(0);
  const uPresence = uniform(0);
  const uDisturbanceActive = uniform(0);

  // Phase 2: GPU ping-pong disturbance simulation (two StorageTextures + two compute nodes built once).
  const disturbA = hasDisturbance ? createDisturbanceTex() : undefined;
  const disturbB = hasDisturbance ? createDisturbanceTex() : undefined;
  const uPhase = uniform(0, 'int');
  const uSimDt = uniform(0.016);
  const uSimScroll = uniform(new Vector2(0, 0));
  const uSimRefill = uniform(tuning.refillSpeed);
  const uSimCarveSpeed = uniform(tuning.carveSpeed);
  const uSimWaveSpeed = uniform(tuning.flowSpeed / (tuning.radius * 2));
  const uSimVorticity = uniform(tuning.vorticity / (tuning.radius * 2));
  const uSimPushSpeed = uniform(SIM_PUSH_SPEED / (tuning.radius * 2));
  const uSimPushReach = uniform(1.5 / (tuning.radius * 2));
  const uSimBrushCount = uniform(0, 'int');
  const brushFromValues = Array.from(
    { length: MAX_BRUSHES },
    () => new Vector4()
  );
  const brushToValues = Array.from(
    { length: MAX_BRUSHES },
    () => new Vector4()
  );
  const uBrushesFrom = uniformArray(brushFromValues, 'vec4');
  const uBrushesTo = uniformArray(brushToValues, 'vec4');

  const zeroLod = float(0);

  /** Builds one ping-pong compute step reading `src` and writing `dst` (immutable bind group). */
  const buildDisturbanceStep = (
    src: StorageTexture,
    dst: StorageTexture,
    label: string
  ) => {
    const size = DISTURBANCE_SIZE;
    const invSize = 1 / size;
    const px = vec2(invSize, invSize);

    /** Reads last frame's disturbance state, returning zero outside the snapped window. */
    const prev = (uv: Node<'vec2'>) => {
      const inside = uv.x
        .greaterThanEqual(0)
        .and(uv.y.greaterThanEqual(0))
        .and(uv.x.lessThanEqual(1))
        .and(uv.y.lessThanEqual(1));

      return select(inside, texture(src, uv).level(zeroLod), vec4(0));
    };

    const kernel = Fn(() => {
      const cell = ivec2(globalId.xy);

      If(
        cell.x.greaterThanEqual(size).or(cell.y.greaterThanEqual(size)),
        () => {
          Return();
        }
      );

      const uv = vec2(cell).add(0.5).mul(invSize);
      const base = uv.add(uSimScroll);
      const center = prev(base);
      const vel = center.yz;
      const nl = prev(base.sub(vec2(invSize, 0)));
      const nr = prev(base.add(vec2(invSize, 0)));
      const nd = prev(base.sub(vec2(0, invSize)));
      const nu = prev(base.add(vec2(0, invSize)));
      const inv2 = float(0.5 * size);
      // Gentle clamped divergence so shallow-water continuity piles a soft rim without draining a huge crater.
      const div = clamp(
        nr.y.sub(nl.y).add(nu.z.sub(nd.z)).mul(inv2).mul(0.25),
        -3,
        3
      );
      const gradCarved = vec2(nr.x.sub(nl.x), nu.x.sub(nd.x)).mul(inv2);
      const curl = clamp(nr.z.sub(nl.z).sub(nu.y.sub(nd.y)).mul(inv2), -8, 8);

      // Compact 3×3 vorticity confinement so wakes keep swirling without exploding.
      const r2 = prev(base.add(vec2(2 * invSize, 0))).yz;
      const l2 = prev(base.sub(vec2(2 * invSize, 0))).yz;
      const u2 = prev(base.add(vec2(0, 2 * invSize))).yz;
      const d2 = prev(base.sub(vec2(0, 2 * invSize))).yz;
      const ru = prev(base.add(px)).yz;
      const rd = prev(base.add(vec2(invSize, -invSize))).yz;
      const lu = prev(base.add(vec2(-invSize, invSize))).yz;
      const ld = prev(base.sub(px)).yz;
      const curlR = r2.y.sub(vel.y).sub(ru.x.sub(rd.x)).mul(inv2);
      const curlL = vel.y.sub(l2.y).sub(lu.x.sub(ld.x)).mul(inv2);
      const curlU = ru.y.sub(lu.y).sub(u2.x.sub(vel.x)).mul(inv2);
      const curlD = rd.y.sub(ld.y).sub(vel.x.sub(d2.x)).mul(inv2);
      const gradCurl = vec2(
        abs(curlR).sub(abs(curlL)),
        abs(curlU).sub(abs(curlD))
      );
      const nCurl = gradCurl.div(max(length(gradCurl), 1e-5));
      const confinement = vec2(nCurl.y, nCurl.x.negate())
        .mul(curl)
        .mul(uSimVorticity);

      // Semi-Lagrangian advection with mild diffusion.
      const srcUv = base.sub(vel.mul(uSimDt));
      const here = prev(srcUv);
      const around = prev(srcUv.add(vec2(invSize, 0)))
        .add(prev(srcUv.sub(vec2(invSize, 0))))
        .add(prev(srcUv.add(vec2(0, invSize))))
        .add(prev(srcUv.sub(vec2(0, invSize))))
        .mul(0.25);
      const advected = mix(here, around, SIM_DIFFUSION);

      // Shallow-water continuity + pressure + exponential healing back to rest.
      const h = float(1).sub(advected.x);
      const carved = float(1)
        .sub(max(h.sub(h.mul(div).mul(uSimDt)), 0))
        .mul(exp(uSimRefill.negate().mul(uSimDt)))
        .toVar();
      const v = advected.yz
        .add(
          gradCarved
            .mul(uSimWaveSpeed.mul(uSimWaveSpeed))
            .add(confinement)
            .mul(uSimDt)
        )
        .mul(exp(uSimDt.mul(-VELOCITY_DAMPING)))
        .toVar();

      const carveK = float(1).sub(exp(uSimCarveSpeed.negate().mul(uSimDt)));
      const injectK = float(1).sub(exp(uSimDt.mul(-SIM_INJECT_RATE)));

      Loop(uSimBrushCount, ({ i }) => {
        const f = uBrushesFrom.element(i) as unknown as Node<'vec4'>;
        const to = uBrushesTo.element(i) as unknown as Node<'vec4'>;
        const ab = to.xy.sub(f.xy);
        const segT = clamp(
          dot(uv.sub(f.xy), ab).div(max(dot(ab, ab), 1e-8)),
          0,
          1
        );
        const offset = uv.sub(f.xy.add(ab.mul(segT)));
        const dist = length(offset);
        // Carve footprint along the bot's capsule segment (guard radius > 0 so smoothstep never divides by zero).
        const r = max(f.z, 1e-4);
        // `w` holds the brush weight, plus a burst strength above 1 (an impact or a landing clears its disc at once).
        const weight = min(f.w, 1);
        const burst = max(f.w.sub(1), 0);
        const carveMask = float(1)
          .sub(smoothstep(r.mul(0.35), r, dist))
          .mul(weight);

        carved.assign(mix(carved, float(1), carveMask.mul(max(carveK, burst))));

        // Stir velocity around the moving bot (standing bots leave velocity calm).
        const bodySpeed = length(to.zw);
        const pushMask = float(1)
          .sub(smoothstep(r, r.mul(1.6).add(uSimPushReach.mul(0.5)), dist))
          .mul(weight)
          .mul(max(smoothstep(0, uSimWaveSpeed.max(1e-4), bodySpeed), burst));
        const outward = offset.div(max(dist, 1e-5));
        const targetVel = to.zw
          .mul(SIM_DRAG)
          .add(
            outward.mul(
              min(bodySpeed, uSimPushSpeed).add(
                burst.mul(uSimPushSpeed).mul(BURST_PUSH)
              )
            )
          );

        v.assign(mix(v, targetVel, pushMask.mul(max(injectK, burst))));
      });

      const maxSpeed = max(uSimPushSpeed.mul(2), 0.05);
      const clampedV = v.mul(min(float(1), maxSpeed.div(max(length(v), 1e-5))));

      textureStore(
        dst,
        cell,
        vec4(clamp(carved, -0.25, 1), clampedV.x, clampedV.y, 1)
      ).toWriteOnly();
    });

    return kernel()
      .compute(
        // Three r187 accepts a 3D dispatch array at runtime (`ComputeNode.js:300`), though its d.ts types `count` as `number`.
        [Math.ceil(size / 8), Math.ceil(size / 8), 1] as unknown as number,
        [8, 8, 1]
      )
      .setName(label);
  };

  const stepAB =
    disturbA !== undefined && disturbB !== undefined
      ? buildDisturbanceStep(disturbA, disturbB, 'ground fog disturbance A->B')
      : undefined;
  const stepBA =
    disturbA !== undefined && disturbB !== undefined
      ? buildDisturbanceStep(disturbB, disturbA, 'ground fog disturbance B->A')
      : undefined;

  /** Samples the active disturbance ping-pong texture at `uv`, or returns zero when disabled. */
  const sampleDisturbance = (uv: Node<'vec2'>): Node<'vec3'> => {
    if (disturbA === undefined || disturbB === undefined) return vec3(0);

    const raw = select(
      uPhase.equal(0),
      texture(disturbA, uv).level(zeroLod).rgb,
      texture(disturbB, uv).level(zeroLod).rgb
    );

    return raw.mul(uDisturbanceActive);
  };

  /** Maps scene `(wx, wz)` to Torque terrain texture UV. */
  const terrainUv = (worldXZ: Node<'vec2'>) =>
    vec2(
      worldXZ.x
        .sub(uTerrainOrigin.x)
        .mul(uTerrainInvSquare)
        .add(0.5)
        .mul(uTerrainInvSide),
      worldXZ.y
        .negate()
        .sub(uTerrainOrigin.y)
        .mul(uTerrainInvSquare)
        .add(0.5)
        .mul(uTerrainInvSide)
    );

  /** Evaluates the fog layer thickness above ground at `(simUv, worldXZ, dryMargin)`. */
  const fogDepthNode = (
    simUv: Node<'vec2'>,
    worldXZ: Node<'vec2'>,
    dryMargin: Node<'float'>
  ) => {
    const sim = sampleDisturbance(simUv);
    const flow = sim.yz.negate().mul(uFogSize).mul(uStreak);
    const texel = float(2 / DISTURBANCE_SIZE);
    const grad =
      disturbA === undefined
        ? float(0)
        : abs(
            sampleDisturbance(simUv.add(vec2(texel, 0))).x.sub(
              sampleDisturbance(simUv.sub(vec2(texel, 0))).x
            )
          ).add(
            abs(
              sampleDisturbance(simUv.add(vec2(0, texel))).x.sub(
                sampleDisturbance(simUv.sub(vec2(0, texel))).x
              )
            )
          );

    const p = worldXZ.add(flow).mul(uHillScale);
    const crossWind = vec2(uWind.y.negate(), uWind.x);
    const n1 = texture(noiseTex, p.add(uWind.mul(uTime))).level(zeroLod).r;
    const n2 = texture(
      noiseTex,
      p.mul(1.7).add(crossWind.mul(uTime.mul(uMorphSpeed).mul(10)))
    ).level(zeroLod).r;
    const hills = smoothstep(0.2, 0.8, n1.mul(0.6).add(n2.mul(0.4)));

    const covSample = texture(
      noiseTex,
      worldXZ.mul(uCoverageScale).add(uCoverageDrift.mul(uTime))
    ).level(zeroLod).r;
    const coverage = smoothstep(
      uCoverageCutoff,
      uCoverageCutoff.add(uCoverageSoftness),
      covSample
    );

    const dist = length(worldXZ.sub(uFocusXZ));
    const edge = float(1).sub(
      smoothstep(uRadius.sub(uEdgeSoftness), uRadius, dist)
    );
    const shoreLift = smoothstep(-0.05, uWaterFade, dryMargin);
    const amount = clamp(float(1).sub(sim.x), 0, 2)
      .mul(edge)
      .mul(coverage)
      .mul(shoreLift);

    return uFogHeight
      .mul(amount)
      .mul(mix(float(0.25), float(1.3), hills).add(grad.mul(uWakeLift)));
  };

  // Varyings computed from raw `positionGeometry` (never `positionLocal`, which aliases `positionNode` after scaling).
  const vWorldXZ = varying(
    positionGeometry.xz.mul(uFogSize).add(uOriginXZ),
    'vGroundFogWorldXZ'
  );
  const vSimUv = varying(positionGeometry.xz.add(0.5), 'vGroundFogSimUv');

  // Vertex displacement: snap to terrain height + ledge drape + fog hills.
  const vertexPosition = Fn(() => {
    const simUv = positionGeometry.xz.add(0.5);
    const worldXZ = positionGeometry.xz.mul(uFogSize).add(uOriginXZ);
    const sample = terrainTexNode.sample(terrainUv(worldXZ)).level(zeroLod);
    const baseGround = sample.r;
    const dryMargin = sample.g;

    let drapeSum: Node<'float'> = float(0);

    for (const [dx, dz] of DRAPE_DIRS) {
      const tapXZ = worldXZ.add(vec2(dx, dz).mul(uLedgeDrape));

      drapeSum = drapeSum.add(
        terrainTexNode.sample(terrainUv(tapXZ)).level(zeroLod).r
      );
    }

    const drapedGround = select(
      uLedgeDrape.greaterThan(0).and(dryMargin.greaterThan(0)),
      max(baseGround, drapeSum.mul(0.125)),
      baseGround
    );
    const depth = fogDepthNode(simUv, worldXZ, dryMargin);

    return vec3(
      positionGeometry.x.mul(uFogSize),
      drapedGround.add(0.18).add(depth),
      positionGeometry.z.mul(uFogSize)
    );
  })();

  /** Fog top world Y and thickness at an XZ offset (m) from the current fragment. */
  const topAt = (offset: Node<'vec2'>) => {
    const sampleXZ = vWorldXZ.add(offset);
    const sampleUv = vSimUv.add(offset.div(uFogSize));
    const sample = terrainTexNode.sample(terrainUv(sampleXZ)).level(zeroLod);
    const depth = fogDepthNode(sampleUv, sampleXZ, sample.g);

    return vec2(sample.r.add(depth), depth);
  };

  // Fragment shading: smooth 4-tap normal, fake-volume ray thickness, top-to-base density ramp, flow wisps, soft fades.
  const fragmentFields = Fn(() => {
    const e = uFogSize.div(GROUND_FOG_GRID_RES);
    const tPosX = topAt(vec2(e, 0));
    const tNegX = topAt(vec2(e.negate(), 0));
    const tPosZ = topAt(vec2(0, e));
    const tNegZ = topAt(vec2(0, e.negate()));
    const hx = clamp(tPosX.x.sub(tNegX.x), e.mul(-4), e.mul(4));
    const hz = clamp(tPosZ.x.sub(tNegZ.x), e.mul(-4), e.mul(4));
    const layer = tPosX.y.add(tNegX.y).add(tPosZ.y).add(tNegZ.y).mul(0.25);

    const centerSample = terrainTexNode
      .sample(terrainUv(vWorldXZ))
      .level(zeroLod);
    const dry = smoothstep(0, uWaterFade, centerSample.g);

    const fragDist = length(positionView);
    const fragZ = max(positionView.z.negate(), 1e-4);
    const viewDirWorld = normalize(positionWorld.sub(cameraPosition));
    const descent = max(viewDirWorld.y.negate(), 0.18);
    const slab = max(layer, 0.001);
    const tBase = slab.div(descent);

    const rayLen =
      prePassDepth === undefined
        ? tBase
        : (() => {
            const sceneDist = perspectiveDepthToViewZ(
              prePassDepth.sample(screenUV).r,
              cameraNear,
              cameraFar
            ).negate();

            return max(sceneDist.sub(fragZ), 0).mul(fragDist).div(fragZ);
          })();

    // Integral of linear density (0 at top -> 1 at base) clamped to the slab so island edges never blow up against far water.
    const clampedRay = min(rayLen, tBase);
    const baseThickness = clampedRay
      .mul(clampedRay)
      .mul(descent)
      .div(slab.mul(2));

    // Dual-phase flow-map wisps along wind + disturbance velocity.
    const simVel = sampleDisturbance(vSimUv).yz.mul(uFogSize);
    const flowVel = simVel.add(uWind.mul(12));
    const phase = uTime.div(max(uDetailCycle, 0.1));
    const p0 = fract(phase);
    const p1 = fract(phase.add(0.5));
    const dp = vWorldXZ.mul(uDetailScale);
    const n0 = texture(
      noiseTex,
      dp.sub(flowVel.mul(p0).mul(uDetailCycle).mul(uDetailScale))
    ).r;
    const n1 = texture(
      noiseTex,
      dp
        .add(vec2(0.37, 0.71))
        .sub(flowVel.mul(p1).mul(uDetailCycle).mul(uDetailScale))
    ).r;
    const wisps = mix(n0, n1, abs(float(1).sub(p0.mul(2))));
    const thickness = baseThickness.mul(
      mix(float(1), smoothstep(0.15, 0.85, wisps).mul(2), uDetailStrength)
    );

    const alpha = float(1)
      .sub(exp(thickness.negate().mul(uDensity)))
      .mul(smoothstep(0, uGroundSoftness, layer))
      .mul(dry)
      .mul(smoothstep(0, uCameraFade, fragDist))
      .mul(uPresence);

    const worldNormal = normalize(vec3(hx.negate(), e.mul(2), hz.negate()));

    return vec4(worldNormal, clamp(alpha, 0, 1));
  })();

  const material = new MeshLambertNodeMaterial();

  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.fog = true;
  material.side = FrontSide;
  material.positionNode = vertexPosition;
  material.normalNode = transformNormalToView(fragmentFields.xyz);
  material.colorNode = uFogColour.mul(uLighting);
  material.emissiveNode = uFogColour.mul(float(1).sub(uLighting));
  material.opacityNode = fragmentFields.w;

  const geometry = new PlaneGeometry(
    1,
    1,
    GROUND_FOG_GRID_RES,
    GROUND_FOG_GRID_RES
  );

  geometry.rotateX(-Math.PI / 2);

  const mesh = new Mesh(geometry, material);

  mesh.name = 'volumetrics: ground-fog';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);

  // Persistent per-frame state (zero allocations in `frame`).
  let hasTerrain = false;
  /** The terrain the brushes test their height against (the same heights the sheet's texture holds). */
  let brushTerrain: GroundFogTerrain | undefined;

  /** Terrain height (m) under a scene-space point: the nearest square of the repeating block. */
  const groundHeightAt = (x: number, z: number) => {
    if (brushTerrain === undefined) return Number.NEGATIVE_INFINITY;

    const { heights, origin, squareSize } = brushTerrain;
    const col = Math.round((x - origin[0]) / squareSize) & TERRAIN_SIDE_MASK;
    const row = Math.round((-z - origin[1]) / squareSize) & TERRAIN_SIDE_MASK;

    return (heights[row * TERRAIN_BLOCK_SQUARES + col] ?? 0) * HEIGHT_SCALE;
  };
  let waterTree: TranslucentTree = undefined;
  let waterCount = 0;
  let waterSurfaceY = 0;
  let cellX = 0;
  let cellZ = 0;
  let cellInitialised = false;
  let lastSeconds = Number.NaN;
  let pingPong = 0;

  // Mover tracking by entity id (preallocated): last scene position, height above the ground and vanish burst.
  const currDisturbers = new Float32Array(MAX_DISTURBERS * DISTURBER_STRIDE);
  const trackId = new Int32Array(MAX_DISTURBERS).fill(-1);
  const trackPos = new Float32Array(MAX_DISTURBERS * 3);
  const trackAbove = new Float32Array(MAX_DISTURBERS);
  const trackVanish = new Float32Array(MAX_DISTURBERS);
  const trackSeen = new Uint8Array(MAX_DISTURBERS);
  let disturberCount = 0;
  // Live bursts (an impact, a landing): scene `x, z`, radius (m) and the seconds left.
  const bursts = new Float32Array(MAX_BURSTS * 4);
  let nextBurst = 0;

  /** Starts a burst at a scene point; the oldest is reused when every slot is live. */
  const addBurst = (x: number, z: number, radius: number) => {
    const base = nextBurst * 4;

    bursts[base] = x;
    bursts[base + 1] = z;
    bursts[base + 2] = radius;
    bursts[base + 3] = BURST_SECONDS;
    nextBurst = (nextBurst + 1) % MAX_BURSTS;
  };

  const eyeScratch = new Vector3();

  /** Updates the sheet's colour from the scene's existing fog ambient and the map look tint. */
  const syncFogColour = (look: GroundFogLook) => {
    const ambient = fog.slots[0]?.ambient.value;

    if (ambient !== undefined) {
      // Combine the scene's storm/ambient fog colour with the map's ground fog tint so mist sits in the storm palette.
      uFogColour.value.setRGB(
        ambient.x * look.colour[0] * 1.4 + 0.03 * look.colour[0],
        ambient.y * look.colour[1] * 1.4 + 0.03 * look.colour[1],
        ambient.z * look.colour[2] * 1.4 + 0.03 * look.colour[2]
      );
    } else {
      uFogColour.value.setRGB(look.colour[0], look.colour[1], look.colour[2]);
    }
  };

  return {
    /** Diagnostic summary for tests and the Inspector. */
    describe: () => ({
      active: mesh.visible,
      disturbance:
        hasDisturbance && tuning.disturbance && activeLook.groundFog !== null,
      fogColour: [uFogColour.value.r, uFogColour.value.g, uFogColour.value.b],
      fogHeight: uFogHeight.value,
      gridRes: GROUND_FOG_GRID_RES,
      hasPrePassDepth: prePassDepth !== undefined,
      hasTerrain,
      originXZ: [uOriginXZ.value.x, uOriginXZ.value.y],
      presence: uPresence.value,
      renderOrder: mesh.renderOrder,
      waterSurfaceY
    }),
    /** Frees every GPU resource owned by the ground fog and removes its mesh from the scene. */
    dispose: () => {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      noiseTex.dispose();
      terrainTex.dispose();
      stepAB?.dispose();
      stepBA?.dispose();
      disturbA?.dispose();
      disturbB?.dispose();
    },
    /** Per-frame update (zero allocations): snaps window, updates uniforms, runs optional disturbance compute. */
    frame: (clock?: GroundFogClock) => {
      const look = activeLook.groundFog;
      const shouldDraw = hasTerrain && look !== null && tuning.enabled;

      mesh.visible = shouldDraw;
      if (!shouldDraw) {
        uPresence.value = 0;
        return;
      }

      const seconds = clock?.seconds ?? 0;
      const dt = Number.isNaN(lastSeconds)
        ? 0.016
        : Math.min(Math.max(seconds - lastSeconds, 0), MAX_SIM_DT);

      lastSeconds = seconds;

      const radius = tuning.radius;
      const fogSize = radius * 2;
      const texel = fogSize / DISTURBANCE_SIZE;

      eyeScratch.setFromMatrixPosition(camera.matrixWorld);
      const nextCellX = snapGridCell(eyeScratch.x, texel);
      const nextCellZ = snapGridCell(eyeScratch.z, texel);
      let scrollX = 0;
      let scrollZ = 0;

      if (!cellInitialised) {
        cellX = nextCellX;
        cellZ = nextCellZ;
        cellInitialised = true;
      } else if (nextCellX !== cellX || nextCellZ !== cellZ) {
        scrollX = (nextCellX - cellX) / DISTURBANCE_SIZE;
        scrollZ = (nextCellZ - cellZ) / DISTURBANCE_SIZE;
        cellX = nextCellX;
        cellZ = nextCellZ;
      }

      const originX = cellX * texel;
      const originZ = cellZ * texel;

      mesh.position.set(originX, 0, originZ);
      mesh.renderOrder = groundFogRenderOrder(
        waterTree,
        waterCount,
        eyeScratch.y,
        waterSurfaceY + 0.5
      );

      uOriginXZ.value.set(originX, originZ);
      uFocusXZ.value.set(eyeScratch.x, eyeScratch.z);
      uFogSize.value = fogSize;
      uRadius.value = radius;
      uEdgeSoftness.value = tuning.edgeSoftness;
      uFogHeight.value = look.height * tuning.heightScale;
      uDensity.value = look.density * tuning.densityScale * context.density;
      uLighting.value = look.lighting;
      uGroundSoftness.value = tuning.groundSoftness;
      uWaterFade.value = tuning.waterFade;
      uCameraFade.value = tuning.cameraFade;
      uHillScale.value = look.hillScale;
      uMorphSpeed.value = tuning.morphSpeed;
      uCoverageScale.value = look.coverageScale;
      uCoverageCutoff.value = look.coverageCutoff;
      uCoverageSoftness.value = look.coverageSoftness;
      uLedgeDrape.value = tuning.ledgeDrape;
      uDetailStrength.value = tuning.detailStrength;
      uDetailScale.value = tuning.detailScale;
      uDetailCycle.value = tuning.detailCycle;
      uWakeLift.value = tuning.wakeLift;
      uStreak.value = tuning.streak;
      uTime.value = seconds;
      uPresence.value = 1;

      // Mission wind (Torque windX, windY -> scene X, -Z) with a gentle calm-air floor so mist always drifts slowly.
      const wx = clock?.windX ?? 0;
      const wy = clock?.windY ?? 0;
      const ws = clock?.windSpeed ?? 0;
      const windScale = look.windScale;
      const driftX = ws > 0.05 ? wx * ws * windScale * 0.08 : 0.018;
      const driftZ = ws > 0.05 ? -wy * ws * windScale * 0.08 : 0.008;

      uWind.value.set(driftX, driftZ);
      uCoverageDrift.value.set(driftX * 0.25, driftZ * 0.25);

      syncFogColour(look);

      // Phase 2: GPU ping-pong disturbance simulation.
      const runDisturbance =
        hasDisturbance &&
        tuning.disturbance &&
        stepAB !== undefined &&
        stepBA !== undefined;

      uDisturbanceActive.value = runDisturbance ? 1 : 0;

      if (runDisturbance && dt > 0) {
        uSimDt.value = dt;
        uSimScroll.value.set(scrollX, scrollZ);
        uSimRefill.value = tuning.refillSpeed;
        uSimCarveSpeed.value = tuning.carveSpeed;
        uSimWaveSpeed.value = tuning.flowSpeed / fogSize;
        uSimVorticity.value = tuning.vorticity / fogSize;
        uSimPushSpeed.value = SIM_PUSH_SPEED / fogSize;
        uSimPushReach.value = 1.5 / fogSize;

        let brushCount = 0;
        const invDt = 1 / Math.max(dt, 0.001);
        const baseRadiusUv = tuning.carveRadius / fogSize;

        trackSeen.fill(0);

        for (let i = 0; i < disturberCount; i += 1) {
          const at = i * DISTURBER_STRIDE;
          const bx = currDisturbers[at] ?? 0;
          const by = currDisturbers[at + 1] ?? 0;
          const bz = currDisturbers[at + 2] ?? 0;
          const bRad = currDisturbers[at + 3] ?? 1;
          const id = currDisturbers[at + 4] ?? 0;
          let slot = trackId.indexOf(id);
          const known = slot !== -1;

          if (!known) slot = trackId.indexOf(-1);
          if (slot === -1) continue;

          const above = by - groundHeightAt(bx, bz);
          const prevX = known ? (trackPos[slot * 3] ?? bx) : bx;
          const prevY = known ? (trackPos[slot * 3 + 1] ?? by) : by;
          const prevZ = known ? (trackPos[slot * 3 + 2] ?? bz) : bz;
          const fallSpeed = (prevY - by) * invDt;

          // Something dropping into the layer (a jump's landing, a falling crate, a shell) throws the fog outward.
          if (
            known &&
            (trackAbove[slot] ?? 0) > LANDING_HEIGHT &&
            above <= LANDING_HEIGHT &&
            fallSpeed > LANDING_MIN_SPEED
          ) {
            addBurst(bx, bz, landingBurstRadius(fallSpeed) * bRad);
          }

          trackId[slot] = id;
          trackPos[slot * 3] = bx;
          trackPos[slot * 3 + 1] = by;
          trackPos[slot * 3 + 2] = bz;
          trackAbove[slot] = above;
          trackVanish[slot] = currDisturbers[at + 5] ?? 0;
          trackSeen[slot] = 1;

          const toU = (bx - originX) / fogSize + 0.5;
          const toV = (bz - originZ) / fogSize + 0.5;

          if (toU < -0.05 || toU > 1.05 || toV < -0.05 || toV > 1.05) continue;

          let fromU = (prevX - originX) / fogSize + 0.5;
          let fromV = (prevZ - originZ) / fogSize + 0.5;

          // A teleport (a respawn) would smear a streak across the sheet: start afresh.
          if (
            Math.abs(toU - fromU) > MAX_BRUSH_STEP_UV ||
            Math.abs(toV - fromV) > MAX_BRUSH_STEP_UV
          ) {
            fromU = toU;
            fromV = toV;
          }

          // Only what moves inside the layer stirs it: fade the brush out above the fog top.
          const reach = Math.min(
            Math.max((BRUSH_CEILING - above) / BRUSH_CEILING_FADE, 0),
            1
          );

          if (reach <= 0 || brushCount >= MAX_BRUSHES - MAX_BURSTS) continue;

          const fromVec = brushFromValues[brushCount];
          const toVec = brushToValues[brushCount];

          if (fromVec !== undefined && toVec !== undefined) {
            fromVec.set(fromU, fromV, baseRadiusUv * bRad, reach);
            toVec.set(toU, toV, (toU - fromU) * invDt, (toV - fromV) * invDt);
            brushCount += 1;
          }
        }

        // A mover that left the list near the ground with a vanish burst (a projectile's impact) blows the fog away.
        for (let slot = 0; slot < MAX_DISTURBERS; slot += 1) {
          if (trackId[slot] === -1 || trackSeen[slot] === 1) continue;

          const vanish = trackVanish[slot] ?? 0;

          if (vanish > 0 && (trackAbove[slot] ?? 0) < IMPACT_HEIGHT) {
            addBurst(
              trackPos[slot * 3] ?? 0,
              trackPos[slot * 3 + 2] ?? 0,
              vanish
            );
          }

          trackId[slot] = -1;
        }

        for (let index = 0; index < MAX_BURSTS; index += 1) {
          const base = index * 4;
          const left = bursts[base + 3] ?? 0;

          if (left <= 0) continue;

          bursts[base + 3] = left - dt;

          const u = ((bursts[base] ?? 0) - originX) / fogSize + 0.5;
          const v = ((bursts[base + 1] ?? 0) - originZ) / fogSize + 0.5;
          const fromVec = brushFromValues[brushCount];
          const toVec = brushToValues[brushCount];

          if (fromVec !== undefined && toVec !== undefined) {
            fromVec.set(
              u,
              v,
              (bursts[base + 2] ?? 0) / fogSize,
              1 + left / BURST_SECONDS
            );
            toVec.set(u, v, 0, 0);
            brushCount += 1;
          }
        }

        uSimBrushCount.value = brushCount;

        if (pingPong === 0) {
          void renderer.compute(stepAB);
          pingPong = 1;
          uPhase.value = 1;
        } else {
          void renderer.compute(stepBA);
          pingPong = 0;
          uPhase.value = 0;
        }
      } else if (!runDisturbance) {
        // A paused sim forgets its movers, so resuming starts no stale burst.
        trackId.fill(-1);
      }
    },
    /** Number of live GPU resources owned (geometry + material + noise + terrain + optional 2 storage textures). */
    ownedResources: () => (hasDisturbance ? 6 : 4),
    /**
     * Updates the current frame's movers: `DISTURBER_STRIDE` floats each (scene-space `x, y, z`, the brush radius
     * scale, the entity id, and the radius in metres of the burst it leaves when it vanishes near the ground, 0 for
     * none), packed into a flat `Float32Array`, zero allocation.
     */
    setDisturbers: (packed: Float32Array, count: number) => {
      const n = Math.min(Math.max(count, 0), MAX_DISTURBERS);

      for (let i = 0; i < n * DISTURBER_STRIDE; i += 1) {
        currDisturbers[i] = packed[i] ?? 0;
      }

      disturberCount = n;
    },
    /** Installs or clears the map's terrain heightfield and water regions. */
    setTerrain: (terrain: GroundFogTerrain | undefined) => {
      writeTerrainHeightTex(terrainHalf, terrainTex, terrain);
      brushTerrain = terrain;
      if (terrain === undefined) {
        hasTerrain = false;
        waterTree = undefined;
        waterCount = 0;
        waterSurfaceY = 0;
        cellInitialised = false;
        return;
      }

      uTerrainOrigin.value.set(terrain.origin[0], terrain.origin[1]);
      uTerrainInvSquare.value = 1 / terrain.squareSize;
      uTerrainInvSide.value = 1 / TERRAIN_BLOCK_SQUARES;
      hasTerrain = true;
      waterCount = terrain.waters.length;
      waterTree = buildTranslucentTree(
        terrain.waters.map((water) => ({
          area: water.scale[0] * water.scale[1],
          surfaceZ: water.position[2] + water.scale[2]
        }))
      );
      waterSurfaceY =
        terrain.waters.reduce(
          (maxY, water) => Math.max(maxY, water.position[2] + water.scale[2]),
          Number.NEGATIVE_INFINITY
        ) || 0;
      if (!Number.isFinite(waterSurfaceY)) waterSurfaceY = 0;
      cellInitialised = false;
    }
  };
};

/** The ground fog feature instance: the return value of {@link createGroundFog}. */
export type GroundFog = ReturnType<typeof createGroundFog>;
