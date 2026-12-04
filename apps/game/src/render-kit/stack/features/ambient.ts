// The Modern ambient (T-458; global-illumination.md "Ambient as built", ambient-occlusion.md "As built"): the sky
// ambient in place of T-453's interim hemisphere, the static BVH of the match, the terrain sky visibility and the static
// sun shadow baked against it, the lighting rebake scheduler that keeps the static sun shadow and the sky ambient
// current, and screen-space AO. Everything reaches the materials through the pipeline's `lighting` seam:
//   - `getGI` (slot `gi`): the sky ambient's irradiance at the (bent) normal, hemisphere or SH, at the mission level;
//   - `getAO` (slot `ao`): sky visibility times screen-space AO, with the multi-bounce correction; it scales the
//     indirect term only (three.js r187 `PhongLightingModel.indirect`, `PhysicalLightingModel.ambientOcclusion`);
//   - `getShadow` (slot `shadow`): the sun's shadow bounded by the static sun shadow, `min( cascade, static )`.
// The pipeline owns one controller: `set` applies a resolved mix at a frame boundary (nothing in all-classic), `frame`
// runs once before each render (change polling, the scheduler, the geometry bake), and `dispose` frees everything with
// the match. A level change disposes what it replaces after a frame has drawn without it (ADR 0018 Decision 5).
// On GI quality `high` and `ultra` it also owns the probe GI (T-464, `probe-gi.ts`): the BVH then carries albedo and
// emissive, the probes bake through the same scheduler (entry 13), and `getGI` blends the probe irradiance over the sky
// ambient where the grid has probes. Over the probes, the `gi.bounce` lever adds the screen-space bounce (r187
// `SSGINode`, global-illumination.md section 4): its AO takes the AO setting's place and its near-field light is added
// to the irradiance.
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { ssao } from 'three/addons/tsl/display/SSAONode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import {
  clamp,
  diffuseColor,
  dot,
  float,
  Fn,
  If,
  instancedArray,
  instanceIndex,
  inverseSqrt,
  lightPosition,
  lightTargetPosition,
  max,
  min,
  mix,
  normalize,
  normalWorld,
  positionView,
  positionWorld,
  screenUV,
  smoothstep,
  sqrt,
  texture,
  uniform,
  vec3,
  vec4
} from 'three/tsl';
import {
  Box3,
  type Camera,
  type ComputeNode,
  type Light,
  type Node,
  type NodeFrame,
  NodeUpdateType,
  type Object3D,
  type PerspectiveCamera,
  Vector3,
  type WebGPURenderer,
  WGSLNodeBuilder
} from 'three/webgpu';

import type { LightingContribution } from '../lighting-contributions.ts';
import type { SceneLighting } from '../scene-lighting.ts';
import type * as BakesModule from './ambient-bakes.ts';
import type * as ProbeBakesModule from './probe-gi-bakes.ts';
import type * as BvhModule from './static-bvh.ts';

import { activeLook } from '../modern-look.ts';
import { createAmbientGrid, type TerrainBlock } from './ambient-grid.ts';
import {
  type AmbientSetup,
  type AmbientTuning,
  DEFAULT_AMBIENT_TUNING,
  needsBvh,
  sameAo,
  TUNING_EFFECT
} from './ambient-params.ts';
import { collectBakeGeometry } from './bake-geometry.ts';
import { type GridPlacement, gridSample } from './grid-sample.ts';
import { flatSunBounceInto, skyIndirectLevel } from './indirect-boost.ts';
import {
  createRebakeScheduler,
  DEFAULT_REBAKE_TUNING,
  LightingInput,
  type RebakeEntry,
  type RebakeTuning
} from './lighting-rebake.ts';
import { GI_EFFECT, type GiTuning, sameProbeBuild } from './probe-gi-params.ts';
import { createProbeGi } from './probe-gi.ts';
import { type ProbeArea } from './probe-grid.ts';
import {
  anchorScaleInto,
  type ClassicSkyInputs,
  classicSkySource,
  FOLD,
  hemisphereInto,
  projectSkyInto,
  scaleSh,
  type SkyRadianceSource
} from './sky-ambient-sh.ts';

/** The modules that import `three-mesh-bvh`, loaded on the first level that needs the BVH (Classic never loads them). */
type BvhModules = {
  readonly bakes: typeof BakesModule;
  readonly bvh: typeof BvhModule;
  readonly probes: typeof ProbeBakesModule;
};

/** Loads the BVH modules once. */
let bvhModules: Promise<BvhModules> | undefined;

/** The BVH modules, fetched on first use. */
const loadBvhModules = () => {
  bvhModules ??= Promise.all([
    import('./ambient-bakes.ts'),
    import('./static-bvh.ts'),
    import('./probe-gi-bakes.ts')
  ]).then(([bakes, bvh, probes]) => ({ bakes, bvh, probes }));

  return bvhModules;
};

/** What the controller draws with: the pipeline's pieces it reads and the seam it feeds. */
export type AmbientContext = {
  readonly addLighting: (
    contribution: LightingContribution
  ) => Error | undefined;
  readonly camera: Camera;
  /** The frame inputs it reads (the pre-pass depth and normal). */
  readonly input: (
    name: 'prePassDepth' | 'prePassNormal' | 'skySH'
  ) => Error | Node;
  readonly lighting: SceneLighting;
  readonly log?: (
    line: string,
    data: Readonly<Record<string, unknown>>
  ) => void;
  readonly removeLighting: (id: string) => Error | undefined;
  readonly renderer: WebGPURenderer;
  /** The scene pass's colour; read before the scene draws, it is last frame's (the bounce's input, T-463). */
  readonly sceneColour?: () => Node;
  /**
   * The scene pass's previous-frame lit colour (r187 `PassNode.getPreviousTextureNode( 'output' )`), made on first
   * call: the screen-space bounce reads last frame's light, because this frame's is not shaded yet (T-464).
   */
  readonly sceneHistory?: () => Node;
  /**
   * How many times the Modern sky has projected its `skySH` (T-460's clouds, `describe().shRuns`; 0 without them). A
   * change is a `SkyLook` event, so the probes rebake over the sky's new SH (T-450 wave-B fix: the load bake read the SH
   * before its first projection and kept the probes dark).
   */
  readonly skyShRuns?: () => number;
};

/** The static world a match registers: the terrain block and the roots of every static mesh (statics, interiors). */
export type StaticWorld = {
  /** The mission's fog colour, linear: the Classic sky source's horizon. */
  readonly horizon: readonly [number, number, number];
  /**
   * Where the probe grid sits (T-464): its centre (Torque x, y); the size is the `gi.extent` lever. Default: the
   * centre of the static roots' bounds, else the terrain block's centre.
   */
  readonly probeCentre?: readonly [number, number];
  readonly roots: readonly Object3D[];
  readonly terrain?: TerrainBlock;
};

/** The contribution ids, one per slot. */
export const AMBIENT_IDS = {
  ao: 'ambient-occlusion',
  gi: 'sky-ambient',
  micro: 'ao-micro-shadow',
  shadow: 'static-sun-shadow'
} as const;

/**
 * Geometry-bake chunks per frame: one 4,096-texel chunk is about 0.5 to 2 GPU ms at 16 to 32 rays (T-458, measured), so the
 * 16 (256-texel grid) or 64 (512) chunks spread over as many frames.
 */
const GEOMETRY_CHUNKS_PER_FRAME = 1;
/** Luma weights of linear sRGB (Rec. 709): the multi-bounce correction's albedo (r187's AO property is a float). */
const LUMA = vec3(0.2126, 0.7152, 0.0722);

/** One RGB as a tuple. */
type Rgb = [number, number, number];

/** A placement's uniforms-free description for `gridSample`. */
const placementOf = (grid: BakesModule.GridBuffers): GridPlacement => ({
  origin: grid.grid.origin,
  side: grid.grid.side,
  texel: grid.grid.texel
});

/** Where a static world's probe grid sits: its own centre, else the static roots' bounds, else the terrain block's. */
const probeAreaOf = (world: StaticWorld): ProbeArea => {
  if (world.probeCentre !== undefined)
    return { centre: world.probeCentre, size: 0 };

  const bounds = new Box3();

  for (const root of world.roots) bounds.expandByObject(root);
  if (!bounds.isEmpty()) {
    // Scene (x, z) to Torque (x, -z).
    return {
      centre: [
        (bounds.min.x + bounds.max.x) / 2,
        -(bounds.min.z + bounds.max.z) / 2
      ],
      size: 0
    };
  }

  const terrain = world.terrain;
  const half = terrain === undefined ? 0 : terrain.squareSize * 128;

  return {
    centre: [
      (terrain?.origin[0] ?? 0) + half,
      (terrain?.origin[1] ?? 0) + half
    ],
    size: 0
  };
};

/** Creates the controller; it builds nothing until `set` is given a setup. */
// spec: docs/modern-rendering/global-illumination.md#ambient-as-built-t-458
export const createAmbient = (context: AmbientContext) => {
  const { camera, lighting, renderer } = context;
  const tuning: AmbientTuning = { ...DEFAULT_AMBIENT_TUNING };
  const rebakeTuning: RebakeTuning = { ...DEFAULT_REBAKE_TUNING };
  const scheduler = createRebakeScheduler({
    ...(context.log === undefined ? {} : { log: context.log }),
    /** The clock now, ms. */
    now: () => performance.now(),
    tuning: rebakeTuning
  });
  let setup: AmbientSetup | undefined;
  let world: StaticWorld | undefined;
  let bvh: BvhModule.StaticBvh | undefined;
  /** Set once the BVH modules are loaded (before `bvh`). */
  let modules: BvhModules | undefined;
  let bvhError: string | undefined;
  /** Bumped whenever a build is started or the BVH is dropped, so a stale async build is discarded. */
  let bvhGeneration = 0;
  let building = false;
  let bvhLoad: Promise<void> | undefined;
  /** Whether the running build carries the shading attributes probe GI reads (T-464). */
  let buildingShaded = false;
  let disposed = false;
  /** Freed after the next two frames (the frame that drew without them has then finished). */
  let retired: { dispose: () => void; frames: number }[] = [];
  const timings: Record<string, number> = {};

  // The sky ambient: the displayed, previous and target coefficients (folded SH, 27 numbers), written into the uniforms.
  /** One SH coefficient's uniform. */
  const coefficient = () => uniform(new Vector3());
  const shUniforms = [
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient(),
    coefficient()
  ] as const;
  const hemiSky = uniform(new Vector3());
  const hemiGround = uniform(new Vector3());
  /**
   * T-467: the sky part of the ambient, `ambient.intensity` times the Modern look's ambient level (`look.ambient`), which
   * also scales the interim hemisphere; the probes' sun bounce is not scaled by it.
   */
  // spec: docs/modern-rendering/reference-frame.md#look-calibration
  // T-517 Part J: times the sky's indirect boost (`gi.skyBoost` x the look's `giSkyBoost`); the drawn sky never reads it.
  // spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
  const skyLevel = () =>
    skyIndirectLevel(
      tuning.intensity,
      activeLook.ambient,
      probes.tuning(),
      activeLook
    );
  // Written once `probes` exists (`skyLevel` reads its `gi` levers), then on every look or lever change.
  const intensity = uniform(0);
  // T-467: the anchor's hue mix and the ground bounce of the map's look (`MAP_LOOKS`), read each frame.
  const ambientHue = uniform(activeLook.ambientHue).onFrameUpdate(
    () => activeLook.ambientHue
  );
  const groundBounceValue = new Vector3();
  const groundBounce = uniform(groundBounceValue).onFrameUpdate(() =>
    groundBounceValue.set(...activeLook.groundBounce)
  );
  const bend = uniform(0);
  const shShown = new Float64Array(27);
  const shPrevious = new Float64Array(27);
  const shTarget = new Float64Array(27);
  const hemisphere = new Float64Array(6);
  const anchor = new Float64Array(3);
  const skyInputs: ClassicSkyInputs = {
    ambient: [0, 0, 0],
    groundAlbedo: tuning.groundAlbedo,
    horizon: [0.5, 0.5, 0.5],
    sunColor: [1, 1, 1],
    toSun: [0, 1, 0]
  };
  let source: SkyRadianceSource = classicSkySource(skyInputs);
  /** The target's hemisphere colours (the probe sky's anchor), reused. */
  const targetHemisphere = new Float64Array(6);
  // Probe GI (T-464): built over a shaded BVH when the level asks; bakes through the same scheduler (entry 13).
  const probes = createProbeGi({
    ...(context.log === undefined ? {} : { log: context.log }),
    renderer,
    scheduler,
    /** The sky the probe rays see on a miss: the ambient's target, or the Modern sky's `skySH` anchored to it. */
    sky: () => {
      const skySh = context.input('skySH');

      hemisphereInto(targetHemisphere, shTarget);

      return {
        folded: shTarget,
        intensity: skyLevel(),
        skySh: skySh instanceof Error ? undefined : skySh,
        upTarget: [
          targetHemisphere[0] ?? 0,
          targetHemisphere[1] ?? 0,
          targetHemisphere[2] ?? 0
        ]
      };
    },
    sun: lighting.sun
  });

  intensity.value = skyLevel();
  // T-517 Part J: the flat-ground sun bounce where no probe gathers (GI quality low and medium, and outside the probe
  // grid), times the sun's indirect boost, so every level has the bounced sun the probes give. Written each frame from
  // the sun light in place (no allocation); the direct sun is that light, only read here.
  // spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
  const flatBounceValue = new Vector3();
  const flatBounce = uniform(flatBounceValue).onFrameUpdate(() => {
    const at = lighting.sun.position;
    const length = Math.hypot(at.x, at.y, at.z);

    return flatSunBounceInto(
      flatBounceValue,
      lighting.sun,
      length > 0 ? at.y / length : 0,
      tuning.groundAlbedo,
      probes.tuning(),
      activeLook
    );
  });
  /** The last lighting seen, to turn a lever's change into an event (6 compares a frame, nothing allocated). */
  const seen = {
    ambient: new Vector3(-1, -1, -1),
    /** The Modern look's version (T-467): a change is an `AmbientLook` event, as the `ambient` levers' are. */
    lookVersion: -1,
    /** The sky SH projections seen (`skyShRuns`): a new one is a `SkyLook` event. */
    skyShRuns: 0,
    sun: new Vector3(),
    sunColor: new Vector3(-1, -1, -1),
    /** The sun light's intensity: the probe bake reads it (T-464), so a change is a `Sun` event. */
    sunIntensity: -1
  };
  const toSun = new Vector3();

  // The bakes.
  let skyGrid: BakesModule.GridBuffers | undefined;
  let skyBake:
    ReturnType<typeof BakesModule.createSkyVisibilityBake> | undefined;
  /** Next chunk of the running geometry bake, or -1 when none runs. */
  let skyCursor = -1;
  let skyReady = false;
  let virtualShadow:
    ReturnType<typeof BakesModule.createVirtualShadow> | undefined;
  const virtualBias = uniform(tuning.staticSunBias);
  let sunGrid: BakesModule.GridBuffers | undefined;
  let sunBake: ReturnType<typeof BakesModule.createStaticSunBake> | undefined;
  let removeSunEntry: (() => void) | undefined;
  const lift = uniform(tuning.skyLift);
  const sunFade = uniform(tuning.staticSunFade);
  const aoDirect = uniform(tuning.aoDirect);
  /** Where the cascades end (`AmbientSetup.staticSunNear`), metres of view depth; 0 keeps the static term everywhere. */
  const sunNear = uniform(0);

  // The material samples the baked texture. Its first reader drives the pass on the renderer's frame clock.
  let aoSample: Node<'float'> | undefined;
  let aoNode: ReturnType<typeof gtao> | ReturnType<typeof ssao> | undefined;
  let aoBuilt: AmbientSetup['ao'] = null;
  // The screen-space bounce (T-464, `gi.bounce`): built only over the probes, its AO replaces `aoNode`'s.
  let bounceNode: ReturnType<typeof ssgi> | undefined;
  /** Why the bounce is not built while the lever asks for it, or `null`. */
  let bounceRefused: null | string = null;

  /** The contributions now in the pipeline, by id. */
  const added = new Set<string>();

  /** Reads the lighting into the sky source's inputs (scene direction toward the sun, colours). */
  const readLighting = () => {
    toSun.copy(lighting.sun.position).normalize();
    skyInputs.toSun = [toSun.x, toSun.y, toSun.z];
    skyInputs.sunColor = [
      lighting.sun.color.r,
      lighting.sun.color.g,
      lighting.sun.color.b
    ];

    const ambient = lighting.missionAmbient();

    skyInputs.ambient = [ambient.r, ambient.g, ambient.b];
    skyInputs.groundAlbedo = tuning.groundAlbedo;
  };

  /** Writes the shown coefficients into the uniforms (and the hemisphere colours from them). */
  const writeSh = () => {
    for (let index = 0; index < 9; index += 1) {
      shUniforms[index]?.value.set(
        shShown[index * 3] ?? 0,
        shShown[index * 3 + 1] ?? 0,
        shShown[index * 3 + 2] ?? 0
      );
    }
    hemisphereInto(hemisphere, shShown);
    hemiSky.value.set(
      hemisphere[0] ?? 0,
      hemisphere[1] ?? 0,
      hemisphere[2] ?? 0
    );
    hemiGround.value.set(
      hemisphere[3] ?? 0,
      hemisphere[4] ?? 0,
      hemisphere[5] ?? 0
    );
  };

  /** Entry 8: the sky SH and the anchored ambient (CPU). */
  const skyAmbientEntry: RebakeEntry = {
    /** Keeps what is shown as the previous value. */
    beginBlend: () => {
      shPrevious.set(shShown);
    },
    /** Shows the blend at parameter `t`. */
    blend: (t) => {
      for (let index = 0; index < 27; index += 1) {
        const from = shPrevious[index] ?? 0;

        shShown[index] = from + ((shTarget[index] ?? 0) - from) * t;
      }
      writeSh();
    },
    /** The chunk count of a bake. */
    chunks: () => 0,
    id: AMBIENT_IDS.gi,
    /** Runs one chunk. */
    runChunk: () => undefined,
    /**
     * Projects the source and anchors it to the mission ambient now: an up-facing surface gets exactly the mission
     * level. The Classic source's upper hemisphere does not depend on the sun, so a sun move keeps the scale
     * (global-illumination.md 1) and changes only the ground bounce; an ambient lever moves the level.
     */
    stage: () => {
      readLighting();
      projectSkyInto(shTarget, source);
      anchorScaleInto(anchor, shTarget, skyInputs.ambient);
      scaleSh(shTarget, anchor);
    }
  };

  scheduler.register(skyAmbientEntry);

  // Entry 7 (T-466): the Modern sky's SH, blended. T-460's clouds re-project `skySH` after each sky bake, and the
  // materials read it live, so a sky lever's change reached the ambient in one frame. The materials now read
  // `skyShShown`; a new projection is a `SkyLook` event, and the entry crosses `skyShShown` from what was shown to the
  // live `skySH` over `rebake.blendMs` (ADR 0028 Decision 7). Both copies are made once for the controller's life.
  // spec: docs/modern-rendering/lighting-rebakes.md#ambient-as-built-t-458
  // The names are WGSL identifiers (a storage buffer's name becomes its struct's).
  const skyShShown = instancedArray(9, 'vec4').setName('ambientSkySh');
  const skyShPrevious = instancedArray(9, 'vec4').setName(
    'ambientSkyShPrevious'
  );
  const skyShT = uniform(1);
  /** The kernels over the live `skySH` they were built for (a Clouds rebuild publishes a new buffer). */
  let skyShKernels:
    | undefined
    | {
        readonly blend: ComputeNode;
        readonly keep: ComputeNode;
        readonly live: object;
      };
  /** The live `skySH` has not been projected since its Clouds were built: its first projection is shown at once. */
  let skyShFresh = true;

  /** The kernels for the live `skySH` now, or `undefined` without the Modern sky. */
  const skyShKernelsNow = () => {
    const live = context.input('skySH');

    if (live instanceof Error) return undefined;
    if (skyShKernels?.live === live) return skyShKernels;
    skyShKernels?.keep.dispose();
    skyShKernels?.blend.dispose();
    skyShFresh = true;

    const target = live as unknown as {
      readonly element: (index: Node<'uint'>) => Node<'vec4'>;
    };

    skyShKernels = {
      blend: Fn(() => {
        skyShShown
          .element(instanceIndex)
          .assign(
            mix(
              skyShPrevious.element(instanceIndex),
              target.element(instanceIndex),
              skyShT
            )
          );
      })()
        .compute(9)
        .setName('ambient: sky sh blend'),
      keep: Fn(() => {
        skyShPrevious
          .element(instanceIndex)
          .assign(skyShShown.element(instanceIndex));
      })()
        .compute(9)
        .setName('ambient: sky sh keep'),
      live
    };
    // Both pipelines compile now, at a frame boundary, not on a blend's first frame (a compile there stalled the frame
    // and the blend, driven by frame time, crossed in two frames): `keep` copies shown to previous and a blend at
    // `t = 0` writes `previous` back, so nothing shown changes.
    skyShT.value = 0;
    void renderer.compute(skyShKernels.keep);
    void renderer.compute(skyShKernels.blend);

    return skyShKernels;
  };

  /** Entry 7: the sky SH the materials read (GPU, no chunks: the clouds project it). */
  const skyCubeEntry: RebakeEntry = {
    /** Keeps what is shown as the previous value. */
    beginBlend: () => {
      const kernels = skyShKernelsNow();

      if (kernels !== undefined) void renderer.compute(kernels.keep);
    },
    /** Shows the blend at parameter `t`. */
    blend: (t) => {
      const kernels = skyShKernelsNow();

      if (kernels === undefined) return;
      skyShT.value = t;
      void renderer.compute(kernels.blend);
    },
    /** The chunk count of a bake: none, the clouds project the SH. */
    chunks: () => 0,
    id: 'sky-cube',
    /** Runs one chunk. */
    runChunk: () => undefined,
    /** Nothing to stage: the live `skySH` is the target. */
    stage: () => undefined
  };

  scheduler.register(skyCubeEntry);

  /** Entry 11: the static sun shadow (GPU, 4096-texel chunks). */
  const sunEntry: RebakeEntry = {
    /** Keeps what is shown as the previous value. */
    beginBlend: () => {
      sunBake?.keep(renderer);
    },
    /** Shows the blend at parameter `t`. */
    blend: (t) => {
      sunBake?.blend(renderer, t);
    },
    /** The chunk count of a bake. */
    chunks: () => sunBake?.chunks ?? 0,
    id: AMBIENT_IDS.shadow,
    /** Runs one chunk. */
    runChunk: (index) => {
      sunBake?.runChunk(renderer, index);
    },
    /** Stages the entry's new value. */
    stage: () => {
      if (sunBake === undefined) return;
      toSun.copy(lighting.sun.position).normalize();
      sunBake.values.toSun.value.copy(toSun);
      sunBake.values.rays.value = Math.max(1, Math.round(tuning.staticSunRays));
      sunBake.values.tanRadius.value = Math.tan(
        (tuning.staticSunDisc * Math.PI) / 360
      );
      sunBake.values.bias.value = tuning.staticSunBias;
    }
  };

  /** Retires a disposable: freed once two frames have run. */
  const retire = (item: undefined | { dispose: () => void }) => {
    // Called on the item, not detached: a three.js node's `dispose` reads `this` (`dispatchEvent`), and the detached call
    // threw from the frame on every AO level change (T-450 wave-B fix: the harness's console check caught it).
    if (item !== undefined)
      retired.push({
        /** The item's own release. */
        dispose: () => {
          item.dispose();
        },
        frames: 2
      });
  };

  /** The sky-visibility factor and the bend weight at a fragment, or `undefined` without a ready bake. */
  const skyTerms = () => {
    if (skyBake === undefined || skyGrid === undefined || !skyReady)
      return undefined;

    const placement = placementOf(skyGrid);
    const visibility = skyBake.node();
    const ground = skyGrid.groundNode();
    const vis = gridSample(
      placement,
      positionWorld,
      (index) => visibility.element(index),
      vec4(0.5, 0.5, 1, 1)
    ) as Node<'vec4'>;
    const groundY = (
      gridSample(
        placement,
        positionWorld,
        (index) => ground.element(index),
        vec4(0, -1e9, 0, 0)
      ) as Node<'vec4'>
    ).y;
    const h = positionWorld.y.sub(groundY);
    const lifted = clamp(h.div(lift), 0, 1);
    // Ground to head height (bridges included), then the open sky high above the ground (global-illumination.md 2).
    const sky = mix(
      mix(vis.z, vis.w, lifted),
      float(1),
      clamp(h.sub(lift).div(lift), 0, 1)
    );
    const bentXz = vis.xy.mul(2).sub(1);
    const bent = normalize(
      vec3(
        bentXz.x,
        sqrt(max(float(0), float(1).sub(dot(bentXz, bentXz)))),
        bentXz.y
      )
    );

    return { bent, near: float(1).sub(lifted), sky };
  };

  /** The `getGI` irradiance: the sky ambient at the (bent) normal, times the intensity lever. */
  const irradianceNode = (terms: ReturnType<typeof skyTerms>): Node<'vec3'> => {
    const n =
      terms === undefined
        ? normalWorld
        : normalize(mix(normalWorld, terms.bent, bend.mul(terms.near)));
    // The Modern sky's own SH (T-460's `skySH`: nine radiance coefficients of the sky cube, sky and clouds, on the
    // same basis as `projectSkyInto`), present while Clouds quality is above `classic`: its shape, at the mission's
    // level (`hemiSky` is pi x the mission ambient, the Classic source's up irradiance, blended by entry 8).
    const skySh = context.input('skySH');

    if (!(skySh instanceof Error)) {
      // The shown copy, which entry 7 crosses to the live `skySH` after each projection (T-466: no pop).
      const buffer = skyShShown as unknown as {
        readonly element: (index: number) => Node<'vec4'>;
      };
      /** Irradiance of the sky's SH at a unit direction (folded on the fly). */
      const at = (
        x: Node<'float'>,
        y: Node<'float'>,
        z: Node<'float'>
      ): Node<'vec3'> => {
        const terms9: Node<'float'>[] = [
          float(1),
          y,
          z,
          x,
          x.mul(y),
          y.mul(z),
          z.mul(z).mul(3).sub(1),
          x.mul(z),
          x.mul(x).sub(y.mul(y))
        ];
        let sum: Node<'vec3'> = vec3(0);

        for (let index = 0; index < 9; index += 1) {
          sum = sum.add(
            buffer
              .element(index)
              .xyz.mul(FOLD[index] ?? 0)
              .mul(terms9[index] ?? float(0))
          );
        }

        return max(vec3(0), sum);
      };
      const up = at(float(0), float(1), float(0));
      // T-467: per channel the anchor greys the sky to the mission ambient's hue; by luminance it keeps the sky's own
      // (the shade's cool fill); `ambientHue` mixes the two.
      const luma = vec3(0.2126, 0.7152, 0.0722);
      const level = mix(
        hemiSky.div(max(up, vec3(1e-4))),
        vec3(dot(hemiSky, luma).div(max(dot(up, luma), 1e-4))),
        ambientHue
      );

      if (setup?.model === 'hemisphere') {
        const down = at(float(0), float(-1), float(0));

        return mix(down, up, n.y.mul(0.5).add(0.5)).mul(level).mul(intensity);
      }

      return at(n.x, n.y, n.z).mul(level).mul(intensity);
    }

    if (setup?.model === 'hemisphere') {
      return mix(hemiGround, hemiSky, n.y.mul(0.5).add(0.5)).mul(intensity);
    }

    const [c0, c1, c2, c3, c4, c5, c6, c7, c8] = shUniforms;
    const { x, y, z } = n;
    const sum = c0
      .add(c1.mul(y))
      .add(c2.mul(z))
      .add(c3.mul(x))
      .add(c4.mul(x.mul(y)))
      .add(c5.mul(y.mul(z)))
      .add(c6.mul(z.mul(z).mul(3).sub(1)))
      .add(c7.mul(x.mul(z)))
      .add(c8.mul(x.mul(x).sub(y.mul(y))));

    return max(vec3(0), sum).mul(intensity);
  };

  /** The screen-space AO at the fragment, or undefined without one. */
  const screenAo = (): Node<'float'> | undefined =>
    // The bounce's AO takes the AO setting's place: the two never both run (global-illumination.md section 4).
    bounceNode !== undefined
      ? (bounceNode.getAONode().sample(screenUV) as unknown as Node<'vec4'>).r
      : aoSample;

  /**
   * The micro-shadow of the sun at the fragment from the screen-space AO (T-450 fix wave, T-458): the AO's visibility
   * read as a cone of open directions of half-angle `acos( sqrt( 1 - ao ) )` around the normal, and the sun hidden
   * where it is lower over the surface than that cone allows: `saturate( NoL / sqrt( 1 - ao ) )`, Filament's
   * `computeMicroShadowing` (after Chan 2018, "Material Advances in Call of Duty: WWII"). Creases and the ground at a
   * prop's base then darken in sun too, where the AO alone scaled only the ambient (0.3 of the mission level since
   * T-467). `ambient.aoDirect` blends it in; 1 inside a fully open fragment (AO 1) whatever the sun.
   */
  const microShadow = (ao: Node<'float'>, light: Light) => {
    const toSun = lightPosition(light)
      .sub(lightTargetPosition(light))
      .normalize();
    const nol = clamp(dot(normalWorld, toSun), 0, 1);
    const micro = clamp(
      nol.mul(inverseSqrt(float(1).sub(min(ao, 0.9999)))),
      0,
      1
    );

    return mix(float(1), micro, aoDirect);
  };

  /** The `getAO` value: sky visibility times screen-space AO, with the multi-bounce correction when the level asks. */
  const aoValue = (
    terms: ReturnType<typeof skyTerms>
  ): Node<'float'> | undefined => {
    const screen = screenAo();
    const visibility =
      terms === undefined
        ? screen
        : screen === undefined
          ? terms.sky
          : terms.sky.mul(screen);

    if (visibility === undefined) return undefined;
    if (aoBuilt?.multiBounce !== true) return visibility;

    // Jimenez et al. 2016: G( A, rho ) = ( ( a A - b ) A + c ) A, never below A (ambient-occlusion.md "Multi-bounce").
    const rho = dot(diffuseColor.rgb, LUMA);
    const a = rho.mul(2.0404).sub(0.3324);
    const b = rho.mul(4.7951).sub(0.6417);
    const cubic = rho.mul(2.7552).add(0.6903);

    return max(
      visibility,
      visibility.mul(a).sub(b).mul(visibility).add(cubic).mul(visibility)
    );
  };

  /** The static sun term at a fragment, faded out above the ground. */
  const staticSunNode = (): Node<'float'> | undefined => {
    if (sunBake === undefined || sunGrid === undefined) return undefined;

    const placement = placementOf(sunGrid);
    const shown = sunBake.node();
    const ground = sunGrid.groundNode();
    const vis = gridSample(
      placement,
      positionWorld,
      (index) => shown.element(index),
      float(1)
    ) as Node<'float'>;
    const groundY = (
      gridSample(
        placement,
        positionWorld,
        (index) => ground.element(index),
        vec4(0, -1e9, 0, 0)
      ) as Node<'vec4'>
    ).y;

    // Inside the cascades' reach the static term is off, and it fades in across their end (95 % to 110 % of
    // `shadows.distance`, where the cascades fade out): the cascades already draw every caster (the terrain included
    // while `STATIC_SUN_SHADOW_BUILT` is false) at their own resolution, and under the `min` the static texels (one per
    // half terrain square) drew a saw-tooth over the cascades' edges (T-450 fix wave; it showed from 80 % of the reach).
    const depth = positionView.z.negate();
    const far = sunNear
      .greaterThan(0)
      .select(smoothstep(sunNear.mul(0.95), sunNear.mul(1.1), depth), float(1));

    const heightFade = clamp(positionWorld.y.sub(groundY).div(sunFade), 0, 1);
    const horizon = mix(vis, float(1), heightFade);
    const paged =
      virtualShadow?.sample(positionWorld, normalWorld, virtualBias, horizon) ??
      horizon;

    return Fn(() => {
      const shade = float(1).toVar();
      If(far.greaterThan(0), () => {
        shade.assign(mix(float(1), paged, far));
      });
      return shade;
    })();
  };

  /** Removes every contribution, then adds the ones the built pieces give; the pipeline rebuilds once per call. */
  const refreshContributions = () => {
    for (const id of added) context.removeLighting(id);
    added.clear();

    if (setup === undefined) return;

    applyBounce();

    const terms = skyTerms();
    const sky = irradianceNode(terms);
    // Probe GI (T-464): the probes' irradiance where the grid has probes, the sky ambient outside it and before the
    // load bake shows (`weight` carries the grid's edge fade, `gi.share` and the load fade).
    const probe =
      modules === undefined
        ? undefined
        : probes.gatherNode(modules.probes, positionWorld, normalWorld);
    const occlusion = aoValue(terms);
    // The screen-space bounce, added once: r187's example composites `diffuse x gi`, the lighting model gives
    // `irradiance x diffuse / pi`, so the irradiance takes `pi x gi`; divided by the occlusion so `getAO` does not
    // occlude it a second time (`builtinGIContext`, r187 `ContextNode.js:285`).
    const bounce =
      bounceNode === undefined
        ? undefined
        : (bounceNode.getGINode().sample(screenUV) as Node<'vec3'>).rgb
            .mul(Math.PI)
            .div(max(occlusion ?? float(1), float(1e-3)));
    // T-517 Part J: the flat-ground sun bounce joins the sky ambient where the probes do not replace it.
    const open = sky.add(flatBounce.mul(float(1).sub(normalWorld.y).mul(0.5)));
    const probed =
      probe === undefined ? open : mix(open, probe.irradiance, probe.weight);
    // T-467: the map look's ground bounce on down-facing normals (an acid lake's green, the magma's orange under the
    // overhangs), irradiance, so the lighting model's albedo / pi takes it as it takes the sky's.
    const lit = probed.add(
      groundBounce.mul(Math.PI).mul(max(normalWorld.y.negate(), 0))
    );
    const irradiance = bounce === undefined ? lit : lit.add(bounce);
    const sunTerm = staticSunNode();
    const sun = lighting.sun;
    const contributions: LightingContribution[] = [
      {
        context: {
          /** The sky ambient's irradiance for an opaque lit material (r187 `NodeMaterial.setupLights`). */
          getGI: (
            input: Node<'vec3'> | null,
            { material }: { material: { transparent: boolean } }
          ) =>
            material.transparent
              ? input
              : input === null
                ? irradiance
                : input.add(irradiance)
        },
        id: AMBIENT_IDS.gi,
        slot: 'gi'
      }
    ];

    if (occlusion !== undefined) {
      contributions.push({
        context: {
          /** Scales the indirect term only; transparent materials are left alone (`builtinAOContext`). */
          getAO: (
            input: Node<'float'> | null,
            { material }: { material: { transparent: boolean } }
          ) =>
            material.transparent
              ? input
              : input === null
                ? occlusion
                : input.mul(occlusion)
        },
        id: AMBIENT_IDS.ao,
        slot: 'ao'
      });
    }

    const screen = screenAo();

    if (screen !== undefined) {
      const micro = microShadow(screen, sun);

      contributions.push({
        context: {
          /** The sun's shadowed colour times the AO micro-shadow; transparent materials are left alone. */
          getShadow: (
            {
              light,
              shadowColorNode
            }: {
              readonly colorNode: Node<'vec3'>;
              readonly light: unknown;
              readonly shadowColorNode: Node<'vec3'>;
            },
            builder?: { readonly material?: { readonly transparent?: boolean } }
          ) =>
            light === sun && builder?.material?.transparent !== true
              ? shadowColorNode.mul(micro)
              : shadowColorNode
        },
        id: AMBIENT_IDS.micro,
        slot: 'shadow'
      });
    }

    if (sunTerm !== undefined) {
      contributions.push({
        context: {
          /** The sun's shadow bounded by the static term: `min( c x cascade, c x static )` per channel. */
          getShadow: ({
            colorNode,
            light,
            shadowColorNode
          }: {
            readonly colorNode: Node<'vec3'>;
            readonly light: unknown;
            readonly shadowColorNode: Node<'vec3'>;
          }) =>
            light === sun
              ? min(shadowColorNode, colorNode.mul(sunTerm))
              : shadowColorNode
        },
        id: AMBIENT_IDS.shadow,
        slot: 'shadow'
      });
    }

    for (const contribution of contributions) {
      const failure = context.addLighting(contribution);

      if (failure === undefined) added.add(contribution.id);
      else
        context.log?.('ambient contribution refused', {
          id: contribution.id,
          message: failure.message
        });
    }
  };

  /** Drops the bakes (and the static sun entry), retiring their buffers. */
  const dropBakes = () => {
    probes.drop();
    removeSunEntry?.();
    removeSunEntry = undefined;
    retire(skyBake);
    retire(skyGrid);
    retire(sunBake);
    retire(sunGrid);
    retire(virtualShadow);
    virtualShadow = undefined;
    skyBake = undefined;
    skyGrid = undefined;
    sunBake = undefined;
    sunGrid = undefined;
    skyCursor = -1;
    skyReady = false;
  };

  /** Drops the BVH (and everything traced against it). */
  const dropBvh = () => {
    dropBakes();
    retire(bvh);
    bvh = undefined;
    bvhGeneration += 1;
    bvhLoad = undefined;
    building = false;
  };

  /** Builds the bakes the setup asks for over the ready BVH; the static sun shadow is baked now (no blend). */
  const buildBakes = () => {
    if (
      bvh === undefined ||
      modules === undefined ||
      setup === undefined ||
      world?.terrain === undefined
    ) {
      return;
    }

    const { createGridBuffers, createSkyVisibilityBake, createStaticSunBake } =
      modules.bakes;

    const wantSky = setup.skyVisibility;

    if (wantSky !== null && skyBake === undefined) {
      skyGrid = createGridBuffers(
        createAmbientGrid(world.terrain, wantSky.resolution)
      );
      skyBake = createSkyVisibilityBake(bvh, skyGrid);
      skyBake.values.rays.value = wantSky.rays;
      skyBake.values.range.value = tuning.skyRange;
      skyBake.values.lift.value = tuning.skyLift;
      skyBake.values.bias.value = tuning.skyBias;
      skyCursor = 0;
      skyReady = false;
    }

    if (setup.staticSun && sunBake === undefined) {
      // Two texels per terrain square, the grid of the original's terrain lightmap (lighting-shadows.md 2).
      sunGrid = createGridBuffers(createAmbientGrid(world.terrain, 2));
      sunBake = createStaticSunBake(bvh, sunGrid);
      virtualShadow = modules.bakes.createVirtualShadow(bvh, renderer);

      const registered = scheduler.register(sunEntry);

      removeSunEntry = registered instanceof Error ? undefined : registered;

      const started = performance.now();

      scheduler.runNow(LightingInput.Sun);
      timings.staticSunLoadCpuMs = performance.now() - started;
      // The calibration of the chunk estimate (ADR 0017 item 5): the load bake's wall time to the GPU's completion.
      void (
        renderer.backend as {
          device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
        }
      ).device?.queue
        ?.onSubmittedWorkDone?.()
        .then(() => {
          const total = performance.now() - started;
          const chunks = sunBake?.chunks ?? 1;

          timings.staticSunLoadMs = total;
          scheduler.setChunkMs(AMBIENT_IDS.shadow, total / chunks);
        });
    }

    if (setup.probes !== null && probes.describe()?.ready !== true) {
      const failure = probes.build(
        modules.probes,
        bvh,
        world.terrain,
        probeAreaOf(world)
      );

      if (failure !== undefined)
        context.log?.('probe GI not built', { message: failure.message });
    }
  };

  /** Starts the BVH build when a level needs it and the world is known. */
  const ensureBvh = () => {
    if (
      !needsBvh(setup) ||
      world === undefined ||
      bvh !== undefined ||
      building
    )
      return;
    building = true;
    buildingShaded = setup?.probes != null;
    bvhError = undefined;

    const generation = bvhGeneration;
    const started = performance.now();
    const { contents, geometry } = collectBakeGeometry({
      cutouts: tuning.cutouts,
      roots: world.roots,
      // Probe GI's rays read albedo and emissive at a hit (T-464); the other levels keep the position-only copy.
      ...(setup?.probes === null || setup === undefined
        ? {}
        : {
            shading: {
              groundAlbedo: tuning.groundAlbedo,
              texturedAlbedo: probes.tuning().texturedAlbedo
            }
          }),
      ...(world.terrain === undefined ? {} : { terrain: world.terrain })
    });

    timings.collectMs = performance.now() - started;
    bvhLoad = loadBvhModules()
      .then((loaded) => {
        modules = loaded;

        return loaded.bvh.buildStaticBvh(geometry, contents);
      })
      .catch((error: unknown) =>
        error instanceof Error ? error : new Error(String(error))
      )
      .then((result) => {
        if (generation !== bvhGeneration || disposed) {
          if (!(result instanceof Error)) result.dispose();

          return;
        }

        building = false;
        if (result instanceof Error) {
          bvhError = result.message;
          context.log?.(
            'static BVH failed; sky visibility and the static sun shadow stay off',
            {
              message: result.message
            }
          );

          return;
        }

        bvh = result;
        timings.bvhTotalMs = performance.now() - started;
        buildBakes();
        refreshContributions();
      });
  };

  /** Builds or drops screen-space AO for the setup. */
  const applyAo = (next: AmbientSetup['ao']) => {
    if (sameAo(next, aoBuilt) && (next === null) === (aoNode === undefined))
      return undefined;

    retire(aoNode);
    aoNode = undefined;
    aoBuilt = null;
    aoSample = undefined;

    if (next === null) return undefined;

    const depth = context.input('prePassDepth');
    const normal = context.input('prePassNormal');

    if (depth instanceof Error) return depth;
    if (normal instanceof Error) return normal;

    if (next.kind === 'gtao') {
      const node = gtao(depth, normal, camera);

      node.samples.value = next.samples;
      node.radius.value = tuning.aoRadius;
      node.scale.value = tuning.aoIntensity;
      node.thickness.value = tuning.aoThickness;
      // The resolver keeps GTAO only with a temporal resolve (`gtao-needs-temporal`), which accumulates its slices.
      node.useTemporalFiltering = true;
      node.resolutionScale = next.scale;
      aoNode = node;
    } else {
      const node = ssao(depth, normal, camera);

      node.samples.value = next.samples;
      node.radius.value = tuning.aoRadius;
      node.intensity.value = tuning.aoIntensity;
      node.resolutionScale = next.scale;
      aoNode = node;
    }

    // r187 SSAONode and GTAONode prepare their fullscreen materials in setup(). Give the pass its own builder
    // once. A lit material then reads only its target and cannot invalidate the AO and blur shaders.
    aoNode.setup(new WGSLNodeBuilder(camera, renderer));
    const producer = aoNode;
    const sample = texture(producer.getTextureNode().value, screenUV);

    sample.updateBeforeType = NodeUpdateType.FRAME;
    // Draws in the first lit reader's pass, with its actual node frame (also during offscreen captures). The pass's own
    // method, bound once: no port closure stands between the node frame and the pass on every frame, so the draw is
    // the same engine render work it was when materials sampled `getTextureNode()` (T-552 round 2; the gate's
    // `render` engine entry, e2e/allocation-sites.ts).
    sample.updateBefore = producer.updateBefore.bind(producer);
    aoSample = sample.r;
    aoBuilt = next;

    return undefined;
  };

  /** Writes the `gi.bounce*` levers into the built bounce (uniforms; the scale is read at its next `setSize`). */
  const writeBounceTuning = () => {
    if (bounceNode === undefined) return;

    const gi = probes.tuning();

    bounceNode.sliceCount.value = gi.bounceSlices;
    bounceNode.stepCount.value = gi.bounceSteps;
    bounceNode.radius.value = gi.bounceRadius;
    bounceNode.giIntensity.value = gi.bounceIntensity;
    bounceNode.resolutionScale = gi.bounceScale;
  };

  /**
   * The bounce draws at the top level, once a frame before the pipeline renders (`beforeFrame`), never from inside the
   * scene pass. Drawn from there (its `updateBefore` ran when a lit material read it), its quad was built under the
   * scene pass's context and sampled its own AO target (T-464: `GPUValidationError` "[Texture "SSGI.AO"] usage
   * (TextureBinding|RenderAttachment) includes writable usage..."); T-464 swapped the renderer context for the draw, but
   * the nested draw still pulled the pre-pass into the scene pass, the fault that blanked `world_4` for the light buffer
   * (T-463, lighting-shadows.md "Local lights as built"). Materials read its textures, which no longer draw it.
   */
  // spec: docs/modern-rendering/global-illumination.md#screen-space-bounce-as-built-t-464
  const drawBounce = { frames: 0 };
  /** Stops the bounce drawing from its readers; `beforeFrame` draws it. */
  const isolateBounceRender = (node: ReturnType<typeof ssgi>) => {
    node.updateBeforeType = NodeUpdateType.NONE;
  };

  /**
   * Builds or drops the screen-space bounce for the `gi.bounce` lever (global-illumination.md section 4). It sits over
   * the probes only (GI quality `high` and `ultra`), and needs the pre-pass, the `rg11b10ufloat-renderable` feature
   * (`SSGINode.js` `setup`) and the scene history; a missing one is reported by `describe` and builds nothing. The
   * node accumulates its slices through the temporal resolve (`useTemporalFiltering`, as GTAO here).
   */
  // spec: docs/modern-rendering/global-illumination.md#screen-space-bounce-as-built-t-464
  const applyBounce = () => {
    const asked = probes.tuning().bounce;
    const wanted = asked && setup?.probes !== null && setup !== undefined;

    if (!wanted) {
      bounceRefused = asked
        ? 'needs probe GI (GI quality high or ultra)'
        : null;
      retire(bounceNode);
      bounceNode = undefined;

      return;
    }
    if (bounceNode !== undefined) return;

    const depth = context.input('prePassDepth');
    const normal = context.input('prePassNormal');

    if (depth instanceof Error || normal instanceof Error) {
      bounceRefused = 'needs the pre-pass';
    } else if (!renderer.hasFeature('rg11b10ufloat-renderable')) {
      bounceRefused = 'needs the rg11b10ufloat-renderable device feature';
    } else if (context.sceneHistory === undefined) {
      bounceRefused = 'needs the scene history';
    } else {
      // Drawn before the scene pass this frame, so the scene's current colour is last frame's (`beforeFrame`).
      bounceNode = ssgi(
        context.sceneColour?.() ?? context.sceneHistory(),
        depth,
        normal,
        camera as PerspectiveCamera
      );
      bounceNode.useTemporalFiltering = true;
      isolateBounceRender(bounceNode);
      bounceRefused = null;
      writeBounceTuning();
    }
  };

  /** Writes the live AO values into the built node. */
  const writeAoTuning = () => {
    if (aoNode === undefined) return;
    aoNode.radius.value = tuning.aoRadius;
    if ('thickness' in aoNode) {
      aoNode.scale.value = tuning.aoIntensity;
      aoNode.thickness.value = tuning.aoThickness;
    } else {
      aoNode.intensity.value = tuning.aoIntensity;
    }
  };

  /** Records the lighting as seen; true when the sun or the ambient moved since the last call. */
  const lightingChanged = () => {
    const sun = lighting.sun.position;
    const colour = lighting.sun.color;
    const ambient = lighting.missionAmbient();
    let mask = 0;

    if (
      sun.x !== seen.sun.x ||
      sun.y !== seen.sun.y ||
      sun.z !== seen.sun.z ||
      colour.r !== seen.sunColor.x ||
      colour.g !== seen.sunColor.y ||
      colour.b !== seen.sunColor.z ||
      lighting.sun.intensity !== seen.sunIntensity
    ) {
      mask |= LightingInput.Sun;
    }

    if (
      ambient.r !== seen.ambient.x ||
      ambient.g !== seen.ambient.y ||
      ambient.b !== seen.ambient.z ||
      activeLook.version !== seen.lookVersion
    ) {
      mask |= LightingInput.AmbientLook;
      intensity.value = skyLevel();
    }

    const skyShRuns = context.skyShRuns?.() ?? 0;

    if (skyShRuns !== seen.skyShRuns) {
      mask |= LightingInput.SkyLook;
      // A new Clouds' first projection is shown at once (a level change shows its result with no blend, ADR 0028);
      // later ones cross over through entry 7.
      const kernels = skyShKernelsNow();

      if (skyShFresh && kernels !== undefined) {
        skyCubeEntry.beginBlend();
        skyCubeEntry.blend(1);
        skyShFresh = false;
      }
    }

    seen.skyShRuns = skyShRuns;
    seen.sun.copy(sun);
    seen.sunColor.set(colour.r, colour.g, colour.b);
    seen.sunIntensity = lighting.sun.intensity;
    seen.ambient.set(ambient.r, ambient.g, ambient.b);
    seen.lookVersion = activeLook.version;

    return mask;
  };

  /** Runs a batch of sky-visibility chunks and publishes the result when complete. */
  const advanceSkyVisibility = (chunks: number) => {
    if (skyBake === undefined || skyCursor < 0) return;

    const end = Math.min(skyBake.chunks, skyCursor + chunks);

    for (let index = skyCursor; index < end; index += 1)
      skyBake.runChunk(renderer, index);
    skyCursor = end >= skyBake.chunks ? -1 : end;
    if (skyCursor < 0) {
      skyReady = true;
      refreshContributions();
    }
  };

  return {
    /** Finishes the initial visibility and lighting bakes before shader warm-up. */
    // spec: docs/modern-rendering/lighting-rebakes.md#the-scheduler
    bakeInitial: async (signal: AbortSignal) => {
      await bvhLoad;
      if (signal.aborted || disposed || setup === undefined) return;

      advanceSkyVisibility(skyBake?.chunks ?? 0);
      virtualShadow?.frame(
        camera,
        lighting.sun.position,
        sunNear.value,
        tuning.virtualShadowTexel
      );
      const mask = lightingChanged();

      if (mask !== 0) scheduler.runNow(mask);
      scheduler.flushNow();
    },
    /** Draws the bounce after the pre-pass, before lit materials sample its targets. */
    // spec: docs/modern-rendering/global-illumination.md#screen-space-bounce-as-built-t-464
    beforeFrame: () => {
      if (bounceNode === undefined) return;
      // r187 `SSGINode` fills its quad's material in `setup` (`SSGINode.js:658-661`), which runs when a material
      // reading the bounce is built; drawn before that, the quad has one output for the target's two and WebGPU refuses
      // the pipeline (measured, T-463). The first frame after a build reads the empty target instead.
      if (
        (bounceNode as unknown as { _material: { outputNode: unknown } })
          ._material.outputNode === null
      )
        return;

      drawBounce.frames += 1;
      bounceNode.updateBefore({
        frameId: drawBounce.frames,
        renderer
      } as unknown as NodeFrame);
    },
    /** What a test reads: the setup, the built pieces, the BVH, the scheduler and the measured times. */
    describe: () => ({
      ao: aoBuilt,
      bounce:
        bounceNode === undefined
          ? bounceRefused === null
            ? null
            : { refused: bounceRefused }
          : {
              radius: bounceNode.radius.value,
              scale: bounceNode.resolutionScale,
              slices: bounceNode.sliceCount.value,
              steps: bounceNode.stepCount.value
            },
      bvh: bvh?.describe() ?? (building ? 'building' : (bvhError ?? null)),
      contributions: [...added],
      model: setup?.model ?? null,
      probes: probes.describe(),
      scheduler: scheduler.describe(),
      skyVisibility:
        skyGrid === undefined || skyBake === undefined
          ? null
          : {
              bias: skyBake.values.bias.value,
              lift: skyBake.values.lift.value,
              range: skyBake.values.range.value,
              rays: skyBake.values.rays.value,
              ready: skyReady,
              side: skyGrid.grid.side,
              texel: skyGrid.grid.texel
            },
      source:
        context.input('skySH') instanceof Error
          ? source.id
          : 'sky-sh (T-460 skySH)',
      staticSun:
        sunGrid === undefined || sunBake === undefined
          ? null
          : {
              bias: sunBake.values.bias.value,
              rays: sunBake.values.rays.value,
              side: sunGrid.grid.side,
              tanRadius: sunBake.values.tanRadius.value,
              toSun: [
                sunBake.values.toSun.value.x,
                sunBake.values.toSun.value.y,
                sunBake.values.toSun.value.z
              ]
            },
      timings: { ...timings },
      virtualShadow: virtualShadow?.describe() ?? null
    }),
    /** Frees everything now (the match ends). */
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const id of added) context.removeLighting(id);
      added.clear();
      lighting.setRealtimeHemisphere(true);
      dropBvh();
      probes.dispose();
      retire(aoNode);
      aoNode = undefined;
      aoSample = undefined;
      retire(bounceNode);
      bounceNode = undefined;
      for (const item of retired) item.dispose();
      retired = [];
      skyShKernels?.keep.dispose();
      skyShKernels?.blend.dispose();
      skyShKernels = undefined;
      skyShShown.value.dispose();
      skyShPrevious.value.dispose();
    },
    /** Once a frame, before the render: frees retired pieces, turns lighting changes into events, runs the bakes. */
    frame: () => {
      if (retired.length > 0) {
        for (const item of retired) item.frames -= 1;
        const due = retired.filter((item) => item.frames <= 0);

        if (due.length > 0) {
          retired = retired.filter((item) => item.frames > 0);
          for (const item of due) item.dispose();
        }
      }

      probes.frame(rebakeTuning.blendMs);

      if (setup === undefined) return;

      virtualShadow?.frame(
        camera,
        lighting.sun.position,
        sunNear.value,
        tuning.virtualShadowTexel
      );
      const mask = lightingChanged();

      if (mask !== 0) scheduler.event(mask);

      advanceSkyVisibility(GEOMETRY_CHUNKS_PER_FRAME);
      scheduler.frame();
    },
    /** The `gi` levers' live record. */
    giTuning: (): Readonly<GiTuning> => probes.tuning(),
    /** Live GPU resources this controller owns (ADR 0018 Decision 5). */
    ownedResources: () =>
      (bvh === undefined ? 0 : 1) +
      (skyBake === undefined ? 0 : 3) +
      (sunBake === undefined ? 0 : 5) +
      (virtualShadow === undefined ? 0 : 1) +
      (aoNode === undefined ? 0 : 1) +
      (bounceNode === undefined ? 0 : 1) +
      probes.ownedResources(),
    /** The probe GI controller (T-464): its check and description read it. */
    probes,
    /**
     * Development and debug builds: reads a bake's result back (the frame check); `skySh` is the sky SH the materials
     * read (entry 7's shown copy) and `skyShLive` the clouds' own projection (T-466).
     */
    read: async (
      which: 'sky' | 'skySh' | 'skyShLive' | 'sun' | 'sunTarget'
    ) => {
      const live = context.input('skySH');
      const attribute =
        which === 'sky'
          ? skyBake?.result
          : which === 'sun'
            ? sunBake?.display
            : which === 'sunTarget'
              ? sunBake?.target
              : which === 'skySh'
                ? skyShShown.value
                : live instanceof Error
                  ? undefined
                  : (
                      live as unknown as {
                        readonly value: typeof skyShShown.value;
                      }
                    ).value;

      if (attribute === undefined) return undefined;

      return new Float32Array(await renderer.getArrayBufferAsync(attribute));
    },
    /** The rebake scheduler's state now (`idle`, `debouncing`, `baking`, `blending`), cheap enough to read per frame. */
    rebakeState: () => scheduler.state(),
    /** The rebake levers' live record. */
    rebakeTuning: (): Readonly<RebakeTuning> => rebakeTuning,
    /** Development and debug builds: the BVH's CPU any-hit and the grids, for the CPU parity check. */
    reference: () =>
      bvh === undefined
        ? undefined
        : {
            anyHit: bvh.anyHitCpu,
            skyGrid: skyGrid?.grid,
            sunGrid: sunGrid?.grid,
            toSun: [toSun.x, toSun.y, toSun.z] as Rgb
          },
    /**
     * Applies a resolved mix's ambient at a frame boundary: the sky ambient's model, sky visibility, the static sun
     * shadow and screen-space AO. `undefined` (every baked mix, all-classic) removes everything and puts T-453's
     * hemisphere back. The same setup changes nothing.
     */
    set: (next: AmbientSetup | undefined): Error | undefined => {
      if (next === undefined) {
        if (setup === undefined) return undefined;
        setup = undefined;
        probes.setSetup(null);
        for (const id of added) context.removeLighting(id);
        added.clear();
        dropBvh();
        retire(aoNode);
        aoNode = undefined;
        aoBuilt = null;
        aoSample = undefined;
        retire(bounceNode);
        bounceNode = undefined;
        lighting.setRealtimeHemisphere(true);

        return undefined;
      }

      const failure = applyAo(next.ao);

      if (failure !== undefined) return failure;

      const previous = setup;

      setup = next;
      sunNear.value = next.staticSunNear ?? 0;
      bend.value = next.skyVisibility?.bend ?? 0;
      lighting.setRealtimeHemisphere(false);

      if (previous === undefined) {
        lightingChanged();
        scheduler.runNow(LightingInput.AmbientLook);
      }

      // A size or a part dropped: the bakes rebuild over the same BVH.
      if (
        previous !== undefined &&
        (previous.skyVisibility?.resolution !==
          next.skyVisibility?.resolution ||
          (previous.skyVisibility === null) !== (next.skyVisibility === null) ||
          previous.staticSun !== next.staticSun)
      ) {
        dropBakes();
      }

      // Probe GI (T-464): a new build drops the probes; a BVH without (or with needless) shading attributes rebuilds.
      probes.setSetup(next.probes);
      if (!sameProbeBuild(previous?.probes ?? null, next.probes)) probes.drop();
      if (
        (bvh !== undefined && bvh.shaded !== (next.probes !== null)) ||
        (building && buildingShaded !== (next.probes !== null))
      ) {
        dropBvh();
      }

      if (!needsBvh(next)) dropBvh();
      else if (skyBake !== undefined && next.skyVisibility !== null) {
        skyBake.values.rays.value = next.skyVisibility.rays;
      }

      buildBakes();
      ensureBvh();
      refreshContributions();

      return undefined;
    },
    /** Writes `gi` lever values (T-464); each key does what `GI_EFFECT` says. */
    setGiTuning: (values: Partial<GiTuning>) => {
      const effects = new Set(
        Object.keys(values).map((key) => GI_EFFECT[key as keyof GiTuning])
      );

      probes.setTuning(values);
      // The sky boost also scales the sky ambient (live) besides the probes' sky (the rebake below).
      if ('skyBoost' in values) intensity.value = skyLevel();
      if (effects.has('screen')) writeBounceTuning();
      if (effects.has('bounce')) refreshContributions();
      if (effects.has('bvh') && bvh?.shaded === true) {
        dropBvh();
        ensureBvh();
        refreshContributions();
      } else if (effects.has('layout') || effects.has('geometry')) {
        probes.drop();
        buildBakes();
        refreshContributions();
      } else if (effects.has('rebake')) {
        scheduler.event(LightingInput.GiLook);
      }
    },
    /** Writes `rebake` lever values into the scheduler's live record. */
    setRebakeTuning: (values: Partial<RebakeTuning>) => {
      Object.assign(rebakeTuning, values);
    },
    /** Replaces the sky radiance source (the Modern sky phase's cube reduction); the sky ambient rebakes. */
    setSkySource: (next: SkyRadianceSource) => {
      source = next;
      scheduler.event(LightingInput.SkyLook);
    },
    /** Registers the match's static world (or forgets it); a level that needs the BVH builds it now. */
    setStaticWorld: (next: StaticWorld | undefined) => {
      dropBvh();
      world = next;
      skyInputs.horizon = next?.horizon ?? [0.5, 0.5, 0.5];
      if (setup !== undefined) {
        ensureBvh();
        refreshContributions();
      }
    },
    /** Writes `ambient` lever values; each key does what `TUNING_EFFECT` says. */
    setTuning: (values: Partial<AmbientTuning>) => {
      const effects = new Set(
        Object.keys(values).map(
          (key) => TUNING_EFFECT[key as keyof AmbientTuning]
        )
      );

      Object.assign(tuning, values);
      intensity.value = skyLevel();
      lift.value = tuning.skyLift;
      sunFade.value = tuning.staticSunFade;
      virtualBias.value = tuning.staticSunBias;
      aoDirect.value = tuning.aoDirect;
      writeAoTuning();
      if (effects.has('look')) scheduler.event(LightingInput.AmbientLook);
      if (effects.has('sun-bake')) scheduler.event(LightingInput.Sun);
      if (effects.has('sky-bake') && skyBake !== undefined) {
        skyBake.values.range.value = tuning.skyRange;
        skyBake.values.lift.value = tuning.skyLift;
        skyBake.values.bias.value = tuning.skyBias;
        skyCursor = 0;
      }
      if (effects.has('bvh') && bvh !== undefined) {
        dropBvh();
        ensureBvh();
        refreshContributions();
      }
    },
    /** The `ambient` levers' live record. */
    tuning: (): Readonly<AmbientTuning> => tuning
  };
};

/** The ambient controller: the success value of {@link createAmbient}. */
export type Ambient = ReturnType<typeof createAmbient>;
