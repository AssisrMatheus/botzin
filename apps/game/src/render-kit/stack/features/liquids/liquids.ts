// The Modern liquids feature of a pipeline (T-461): the water, acid and lava blocks a scene attaches, and the Liquid
// quality level built now. A level builds the FFT cascades (Medium up), the ripple field, the baked foam pattern and one
// metric bed-depth texture per block, then hands every block its hook; `frame` runs the compute jobs before the scene
// pass (never inside it) and writes the uniforms from the `liquids` tuning and the sun. A level change builds the new
// instance and retires the old one, which the pipeline frees after a frame has drawn without it; Classic builds nothing
// and puts every block's Classic material back.
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
import { uniform } from 'three/tsl';
import {
  type Camera,
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  type DirectionalLight,
  HalfFloatType,
  LinearFilter,
  type Node,
  RedFormat,
  RepeatWrapping,
  Vector2,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { LiquidSurface } from '../../../world/liquid-surface.ts';
import type { FrameInputs } from '../../frame-setup.ts';

import { activeLook } from '../../modern-look.ts';
import {
  createFoamPattern,
  createRippleField,
  createWaveCascades,
  RIPPLE_STAMPS
} from './liquid-compute.ts';
import {
  CLASSIC_LIQUIDS,
  liquidLookValue,
  type LiquidPlan,
  liquidPlan,
  type LiquidSetup,
  liquidTuning,
  sameLiquids,
  spectrumChanged,
  spectrumParamsOf
} from './liquid-params.ts';
import {
  createLiquidUniforms,
  createSurfaceHook,
  createWaterGridGeometry,
  waterGridCentreSpacing
} from './liquid-surface-nodes.ts';

/** Cells per tile of the baked foam pattern (water.md lever `foamCells`, research/foam.md; T-482, restored T-517 Part H). */
const FOAM_CELLS = 8;

/** The metric depth texture's size (water.md "The metric depth texture": 512 x 512 half floats). */
const BED_SIZE = 512;

/** What the feature reads and draws with. */
export type LiquidsContext = {
  readonly camera: Camera;
  readonly inputs: FrameInputs<Node>;
  readonly renderer: WebGPURenderer;
  /** The sun the glint, scatter and caustics follow (the lighting's `DirectionalLight`, toward the light). */
  readonly sun: DirectionalLight;
};

/**
 * The metric depth under a block (water.md "The metric depth texture"): `surfaceZ - bed` over the region at
 * the Classic maps' texel centres, half floats; a block without a bed height is `shoreDepth` deep everywhere.
 */
// spec: docs/modern-rendering/water.md#frame-order-and-inputs
export const buildBedDepth = (
  surface: Pick<
    LiquidSurface,
    'bedHeight' | 'region' | 'shoreDepth' | 'surfaceY' | 'wrapsPeriod'
  >
) => {
  const data = new Uint16Array(BED_SIZE * BED_SIZE);
  const { region } = surface;

  for (let t = 0; t < BED_SIZE; t += 1) {
    for (let s = 0; s < BED_SIZE; s += 1) {
      const height = surface.bedHeight?.(
        region.x0 + ((s + 0.5) * region.sizeX) / BED_SIZE,
        region.y0 + ((t + 0.5) * region.sizeY) / BED_SIZE
      );
      const metres =
        height === undefined ? surface.shoreDepth : surface.surfaceY - height;

      data[t * BED_SIZE + s] = DataUtils.toHalfFloat(metres);
    }
  }

  const texture = new DataTexture(
    data,
    BED_SIZE,
    BED_SIZE,
    RedFormat,
    HalfFloatType
  );
  const wrap = surface.wrapsPeriod ? RepeatWrapping : ClampToEdgeWrapping;

  texture.wrapS = wrap;
  texture.wrapT = wrap;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return texture;
};

/**
 * Whether a block's Modern hook reads the FFT cascades and the ripple field: water always, acid when the level draws
 * acid and lava with the Modern model; lava never (its plates are procedural, `lavaHook`).
 */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const surfaceReadsWaves = (
  surface: Pick<LiquidSurface, 'kind'>,
  plan: Pick<LiquidPlan, 'modernAcidLava'>
) =>
  surface.kind === 'water' || (surface.kind === 'acid' && plan.modernAcidLava);

/** One built level. */
type LiquidsInstance = ReturnType<typeof createInstance>;

/** Builds a level's resources and every surface's hook. */
const createInstance = (
  context: LiquidsContext,
  setup: LiquidSetup,
  plan: LiquidPlan,
  surfaces: readonly LiquidSurface[]
) => {
  const { camera, renderer, sun } = context;
  // T-461 fix: the FFT cascades and the ripple field feed only the water and acid hooks (lava uses a slow analytic
  // swell), so a map whose blocks are all lava (world_4) builds and runs neither: its 0.4 ms of water compute is saved.
  const waves = surfaces.some((surface) => surfaceReadsWaves(surface, plan));
  const cascades =
    plan.fft === null || !waves
      ? undefined
      : createWaveCascades({
          lengths: plan.fft.lengths,
          n: plan.fft.n,
          roundRobin: plan.fft.roundRobin
        });
  const ripples =
    plan.ripples === null || !waves
      ? undefined
      : createRippleField(plan.ripples);
  const grid =
    plan.gridQuads === null || !waves
      ? undefined
      : createWaterGridGeometry(plan.gridQuads);
  const gridSnap =
    plan.gridQuads === null ? 1 : waterGridCentreSpacing(plan.gridQuads);
  // T-517 Part H: the T-482 foam pattern exists only while `liquids.foam` builds the foam (plan.foam above 'none').
  const foam = plan.foam === 'none' ? undefined : createFoamPattern(FOAM_CELLS);
  let baked = false;
  const u = createLiquidUniforms();
  const spectrumLast: number[] = [];

  if (cascades !== undefined && spectrumChanged(liquidTuning, spectrumLast))
    cascades.build(spectrumParamsOf(liquidTuning));

  const parts = surfaces.map((surface) => {
    const modern = surface.kind === 'water' || plan.modernAcidLava;
    const bed = modern ? buildBedDepth(surface) : undefined;
    const drift = uniform(new Vector2());
    const hook =
      bed === undefined
        ? undefined
        : createSurfaceHook(surface, {
            bed,
            cascades,
            drift,
            ...(grid === undefined ? {} : { grid }),
            ...(foam === undefined ? {} : { pattern: foam.pattern }),
            plan,
            ripples,
            u
          });

    surface.setLiquid(hook);

    return { bed, drift, hook, surface };
  });
  let frames = 0;
  // The water's clock (`[0]`, seconds) and the last frame's time (`[1]`, -1 before the first) in typed-array cells: a
  // double stored in a closure variable is a new heap number per frame (T-466).
  const clock = new Float64Array([0, -1]);
  let stepsRun = 0;
  let stampsTaken = 0;
  const at = new Vector3();

  /** Copies the tuning and the sun into the uniforms (once a frame; nothing allocated). */
  const writeUniforms = (dt: number) => {
    const tuning = liquidTuning;

    setIfChanged(u.acidViscosity, tuning.acidViscosity);
    setIfChanged(
      u.shoreWaveHeight,
      liquidLookValue(
        tuning.shoreWaveHeight,
        activeLook.liquids.shoreWaveHeight
      )
    );
    setIfChanged(u.heightScale, tuning.heightScale);
    setIfChanged(u.lavaGlow, tuning.lavaGlow);
    setIfChanged(u.lavaWaveScale, tuning.lavaWaveScale);
    setIfChanged(u.lowSlope, tuning.lowSlope);
    setIfChanged(u.roughnessBase, tuning.roughnessBase);
    setIfChanged(u.waveGlint, tuning.waveGlint);
    setIfChanged(u.waveGlintRoughness, tuning.waveGlintRoughness);
    setIfChanged(u.waveSlopeShade, tuning.waveSlopeShade);
    if (foam !== undefined) {
      // T-482 foam (only while built, T-517 Part H): the look values and the map's authored strengths.
      setIfChanged(u.foamBrightness, tuning.foamBrightness);
      setIfChanged(u.foamCore, tuning.foamCore);
      setIfChanged(u.foamEdge, tuning.foamEdge);
      setIfChanged(u.foamScale, tuning.foamScale);
      setIfChanged(u.foamShallowDepth, tuning.foamShallowDepth);
      setIfChanged(u.foamShoreBand, tuning.foamShoreBand);
      setIfChanged(u.foamShoreSpacing, tuning.foamShoreSpacing);
      setIfChanged(u.foamStrandWidth, tuning.foamStrandWidth);
      setIfChanged(u.foamStrength, tuning.foamStrength);
      setIfChanged(
        u.shoreFoam,
        liquidLookValue(tuning.shoreFoam, activeLook.liquids.shoreFoam)
      );
      setIfChanged(
        u.openWaterFoam,
        liquidLookValue(tuning.openWaterFoam, activeLook.liquids.openWaterFoam)
      );
    }
    u.time.value = clock[0] ?? 0;
    setIfChanged(u.windCos, Math.cos(tuning.windAngle));
    setIfChanged(u.windSin, Math.sin(tuning.windAngle));
    // The real-time sun: toward the light, its colour times intensity.
    u.sunDirection.value.copy(sun.position).normalize();
    u.sunColour.value
      .set(sun.color.r, sun.color.g, sun.color.b)
      .multiplyScalar(sun.intensity);
    setIfChanged(u.sunIntensity, Math.max(sun.intensity, 1e-3));
    // The foam's ambient term (T-482): a quarter of the sun, as before T-517.
    if (foam !== undefined)
      u.ambient.value.copy(u.sunColour.value).multiplyScalar(0.25);

    if (grid !== undefined) {
      camera.getWorldPosition(at);
      u.gridCenter.value.x = Math.round(at.x / gridSnap) * gridSnap;
      u.gridCenter.value.y = Math.round(at.z / gridSnap) * gridSnap;
    }

    if (cascades !== undefined) {
      cascades.uniforms.lambda.value = tuning.choppiness;
      cascades.uniforms.grow.value = tuning.foamGrow;
      cascades.uniforms.decay.value = tuning.foamDecay;
      cascades.uniforms.whitecap.value = tuning.foamWhitecap;
    }

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];

      if (part === undefined) continue;
      // Flow drift (`FlowAngle` degrees, `FlowRate` metres a second), wrapped so the float keeps its precision.
      const angle = (part.surface.flow.angle * Math.PI) / 180;
      const rate = part.surface.flow.rate;
      const value = part.drift.value;

      value.x = (value.x - Math.cos(angle) * rate * dt) % 4096;
      value.y = (value.y + Math.sin(angle) * rate * dt) % 4096;
    }
  };

  return {
    /** The FFT cascades, for the feature scene's check (GPU against the CPU reference). */
    cascades,
    /** Whether the frame input the hooks were built over is still the frame's (always true without refraction). */
    depthIsCurrent: () => true,
    /** The built pieces and their sizes. */
    describe: () => ({
      cascades:
        cascades === undefined
          ? null
          : {
              lastSeconds: [...cascades.lastSeconds],
              lengths: cascades.lengths,
              n: cascades.n,
              roundRobin: cascades.roundRobin
            },
      caustics: plan.caustics,
      depthSource: 'bed',
      foam: plan.foam,
      frames,
      gridQuads: grid === undefined ? null : plan.gridQuads,
      level: setup.level,
      refraction: plan.refraction,
      ripples:
        ripples === undefined
          ? null
          : { size: ripples.size, stamps: stampsTaken, steps: stepsRun },
      seconds: clock[0] ?? 0,
      shoreWaveHeight: u.shoreWaveHeight.value,
      surfaces: parts.map((part) => ({
        kind: part.surface.kind,
        modern: part.hook !== undefined,
        name: part.surface.name
      }))
    }),
    /** Puts every block's Classic material back. */
    detachHooks: () => {
      for (const part of parts) part.surface.setLiquid(undefined);
    },
    /** Frees every texture, buffer and node (the hooks are taken off first by whoever replaces them). */
    dispose: () => {
      for (const part of parts) part.bed?.dispose();
      grid?.dispose();
      foam?.dispose();
      cascades?.dispose();
      ripples?.dispose();
    },
    /** The once-a-frame work, before the scene pass: the spectrum, the cascades, the ripples, the uniforms. */
    frame: () => {
      const now = performance.now();
      const lastNow = clock[1] ?? -1;
      const dt =
        lastNow < 0
          ? 0
          : Math.min((now - lastNow) / 1000, 0.25) * liquidTuning.timeScale;

      const seconds = (clock[0] ?? 0) + dt;

      clock[1] = now;
      clock[0] = seconds;

      frames += 1;
      writeUniforms(dt);
      if (foam !== undefined && !baked) {
        foam.bake(renderer);
        baked = true;
      }

      if (cascades !== undefined) {
        if (spectrumChanged(liquidTuning, spectrumLast))
          cascades.build(spectrumParamsOf(liquidTuning));
        cascades.frame(renderer, seconds);
      }

      if (ripples !== undefined) {
        camera.getWorldPosition(at);
        stampsTaken += ripples.pendingStamps();
        stepsRun += ripples.frame(
          renderer,
          at.x,
          at.z,
          dt,
          liquidTuning.rippleStepHz,
          liquidTuning.rippleDamping
        );
      }
    },
    /** Render resources owned: the cascades' four textures and two buffers, the ripple buffer, the grid, the beds. */
    ownedResources: () =>
      (cascades === undefined ? 0 : 6) +
      (ripples === undefined ? 0 : 1) +
      (grid === undefined ? 0 : 1) +
      (foam === undefined ? 0 : 1) +
      parts.filter((part) => part.bed !== undefined).length,
    /** Adds a ripple stamp (scene axes, metres); `false` without ripples or when the frame's stamps are full. */
    stamp: (x: number, z: number, radius: number, strength: number) =>
      ripples?.addStamp(x, z, radius, strength * liquidTuning.rippleStrength) ??
      false
  };
};

/** Writes a float uniform only when its value changes (T-466: a store is a heap number per frame, T-340). */
const setIfChanged = (node: { value: number }, value: number) => {
  if (node.value !== value) node.value = value;
};

/**
 * The liquids feature of a pipeline: the blocks a scene attaches and the level built now. A level change builds the new
 * instance, hands every block its hook (Classic: none) and retires the old one.
 */
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
export const createLiquids = (
  context: LiquidsContext,
  retire: (old: { readonly dispose: () => void }) => void
) => {
  let setup: LiquidSetup = CLASSIC_LIQUIDS;
  let instance: LiquidsInstance | undefined;
  // The `liquids.foam` lever the instance was built with (T-517 Part H): a change rebuilds, at a frame boundary.
  let builtFoam = liquidTuning.foam;
  let surfaces: readonly LiquidSurface[] = [];

  /** Builds `next` (or nothing for Classic) over the attached surfaces and retires the old instance. */
  const rebuild = (next: LiquidSetup) => {
    builtFoam = liquidTuning.foam;
    const plan = liquidPlan(next, builtFoam);
    const old = instance;

    // The old hooks come off first, so the new instance's hooks are the ones left on the materials.
    old?.detachHooks();
    // Nothing is built without a block to draw it on (a scene with no water pays nothing).
    instance =
      plan.surface && surfaces.length > 0
        ? createInstance(context, next, plan, surfaces)
        : undefined;
    setup = next;
    if (old !== undefined) retire(old);
  };

  return {
    /** Whether a level above `classic` is built. */
    active: () => instance !== undefined,
    /** Attaches a scene's liquid blocks; the level built now is applied to them. Returns the detach. */
    attach: (parts: { readonly surfaces: readonly LiquidSurface[] }) => {
      surfaces = parts.surfaces;
      if (liquidPlan(setup).surface) rebuild(setup);

      return () => {
        if (surfaces !== parts.surfaces) return;
        // The blocks leave with their scene: their hooks come off and the level's resources go with them.
        instance?.detachHooks();
        surfaces = [];
        if (liquidPlan(setup).surface) rebuild(setup);
      };
    },
    /** The FFT cascades of the level built now (the feature scene's check reads them). */
    cascades: () => instance?.cascades,
    /** The level built now and its pieces. */
    describe: () => ({
      ...(instance?.describe() ?? { level: setup.level }),
      attached: surfaces.length
    }),
    /** Frees the instance and puts the Classic materials back. */
    dispose: () => {
      instance?.detachHooks();
      instance?.dispose();
      instance = undefined;
      setup = CLASSIC_LIQUIDS;
    },
    /** The compute jobs and uniforms of the frame (before the scene pass). */
    frame: () => {
      // A `liquids.foam` write builds or drops the foam nodes (a boolean compare a frame, nothing allocated).
      if (liquidTuning.foam !== builtFoam && instance !== undefined)
        rebuild(setup);
      instance?.frame();
    },
    /** Render resources the built level owns. */
    ownedResources: () => instance?.ownedResources() ?? 0,
    /**
     * Applies a resolved Liquid quality level at a frame boundary: the same setup changes nothing unless the frame's
     * pre-pass depth changed under the hooks; anything else rebuilds (the old instance freed after a frame).
     */
    set: (next: LiquidSetup): Error | undefined => {
      if (sameLiquids(next, setup) && (instance?.depthIsCurrent() ?? true))
        return undefined;

      rebuild(next);

      return undefined;
    },
    /** The setup built now. */
    setup: () => setup,
    /** Stamps a ripple at scene `( x, z )` (presentation events: a bot wading, a projectile entering the water). */
    stamp: (x: number, z: number, radius: number, strength: number) =>
      instance?.stamp(x, z, radius, strength) ?? false
  };
};

/** The ripple stamps one frame can take (the stamp array's size). */
export const LIQUID_STAMPS = RIPPLE_STAMPS;

/** A pipeline's liquids feature: the success value of {@link createLiquids}. */
export type Liquids = ReturnType<typeof createLiquids>;
