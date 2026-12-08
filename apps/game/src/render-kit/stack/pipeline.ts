// The match's one render pipeline (ADR 0015): the scene is drawn by a `pass` into a linear half-float target, ordered
// stages may transform it, and an explicit `renderOutput` stage does the tone mapping and the encode. No effect is
// enabled yet; each future effect (volumetrics, god rays, bloom, an anti-aliasing pass) is one stage in its slot and
// edits no other stage. Nothing outside this file calls `renderer.render(scene, camera)` for the match frame.
import {
  context as contextNode,
  cubeTexture,
  type pass,
  renderOutput,
  select,
  uniform,
  vec4
} from 'three/tsl';
import {
  type Camera,
  Color,
  type ColorSpace,
  HalfFloatType,
  type Node,
  type PerspectiveCamera,
  RenderPipeline,
  type Scene,
  type TextureNode,
  type ToneMapping,
  type UniformNode,
  UnsignedByteType,
  type WebGPURenderer
} from 'three/webgpu';

import type { BloomParams } from './features/bloom.ts';
import type { LiquidSetup } from './features/liquids/liquid-params.ts';
import type { LocalLightParams } from './features/local-lights/params.ts';
import type { ParticleSetup } from './features/particles/particle-params.ts';
import type { TextureFilterSetup } from './features/texture-filter-params.ts';
import type { VolumetricsSetup } from './features/volumetrics/volumetric-params.ts';
import type { LightingContribution } from './lighting-contributions.ts';
import type { SceneLighting } from './scene-lighting.ts';
import type { LayerFogUniforms } from './world-fog-layers-node.ts';

import { DEBUG_BUILD } from '../../debug/debug-build.ts';
import { backendIdOf } from '../../engine/backends/backend.ts';
import { stepFoliageWind } from '../world/foliage-wind.ts';
import {
  createDynamicResolution,
  inspectorGpuSample
} from './dynamic-resolution.ts';
import { createAdditivePass } from './features/additive-pass.ts';
import { createAmbient } from './features/ambient.ts';
import {
  cloudsNeedRebuild,
  type CloudsParams
} from './features/clouds/clouds-params.ts';
import {
  type Clouds,
  createClouds,
  createSkyFrame,
  DEFAULT_SKY_HOST,
  type SkyHost
} from './features/clouds/clouds.ts';
import { depthPyramidFeature } from './features/depth-pyramid.ts';
import {
  setModernEffectLook,
  setShapeEmissionLevel,
  softKnee
} from './features/emissive/emissive-output.ts';
import {
  type FrameView,
  type FrameViewInputs,
  frameViewNode,
  VIEW_INPUT
} from './features/frame-view.ts';
import { setVelocityWritten } from './features/hud-velocity.ts';
import {
  createDofStage,
  createLensStage,
  createMotionBlurStage,
  type LensStage
} from './features/lens.ts';
import { createLiquids } from './features/liquids/liquids.ts';
import { rippleEvents } from './features/liquids/ripple-events.ts';
import { createLocalLights } from './features/local-lights/local-lights.ts';
import {
  createModernGrade,
  createModernOutput,
  type CustomGradeLut
} from './features/output-transform.ts';
import { createParticles } from './features/particles/particles.ts';
import { prePassFeature } from './features/pre-pass.ts';
import {
  type ReflectionSetup,
  reflectionTuning
} from './features/reflection-params.ts';
import { createReflections } from './features/reflections.ts';
import { FEATURES } from './features/registry.ts';
import {
  createResolve,
  DEFAULT_TUNABLES,
  type Resolve,
  type ResolveTunables
} from './features/resolve.ts';
import {
  shadowLevers,
  shadowNeedsRebuild,
  type ShadowTuning,
  type SunShadowParams
} from './features/sun-shadow-params.ts';
import { createSunShadows, type SunShadows } from './features/sun-shadows.ts';
import { createTextureFiltering } from './features/texture-filtering.ts';
import { createVolumetrics } from './features/volumetrics/volumetrics.ts';
import {
  CLASSIC_FRAME,
  createFrameInputs,
  type FrameSetup,
  sameFrame
} from './frame-setup.ts';
import { CLASSIC_LENS, type LensSetup, sameLens } from './lens-setup.ts';
import { createLightingContributions } from './lighting-contributions.ts';
import { createOverlayLayers } from './overlay-layers.ts';
import { createStageList, type Stage, STAGE_SLOTS } from './pipeline-stages.ts';
import {
  CLASSIC_RESOLVE,
  graphKeyOf,
  hasResolveStage,
  type ResolveSetup
} from './resolve-setup.ts';

/** A stage over TSL colour nodes. */
export type PipelineStage = Stage<Node, StageContext>;

/** What every stage may read: the scene pass (colour, depth, view Z), the camera and the lighting. */
export type StageContext = {
  readonly camera: Camera;
  readonly lighting: SceneLighting;
  readonly scenePass: ReturnType<typeof pass>;
};

/** Names a texture data type for `describe()`. */
const typeName = (type: number) =>
  type === HalfFloatType
    ? 'HalfFloatType'
    : type === UnsignedByteType
      ? 'UnsignedByteType'
      : String(type);

/** The tone mapping constant by name, for `describe()`. */
const TONE_MAPPING_NAMES = [
  'NoToneMapping',
  'LinearToneMapping',
  'ReinhardToneMapping',
  'CineonToneMapping',
  'ACESFilmicToneMapping',
  'CustomToneMapping',
  'AgXToneMapping',
  'NeutralToneMapping'
] as const;

/** Creates the match pipeline over the renderer, the scene and the camera. */
export const createPipeline = ({
  camera,
  fogUniforms,
  lighting,
  preset: givenPreset,
  renderer,
  scene
}: {
  readonly camera: Camera;
  /** The Modern fog's layer uniforms, which the volumetrics read (T-462); none: no volumetrics are built. */
  readonly fogUniforms?: LayerFogUniforms;
  readonly lighting: SceneLighting;
  readonly preset: {
    readonly features: { readonly bloom?: BloomParams };
    readonly output: { readonly toneMapping: 'none' };
    readonly render: { readonly msaaSamples: number };
  };
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
}) => {
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  // The WebGL 2 backend cannot multisample a pass that shares its depth texture (r187 `WebGLBackend.js`: it warns and
  // draws single-sample), so the passes are asked for no samples there: the same frame, without the warning.
  const multisample = backendIdOf(renderer) === 'webgpu';
  /** The MSAA samples a pass may ask for on this backend. */
  const samplesOf = (samples: number) => (multisample ? samples : 0);
  const preset = {
    ...givenPreset,
    render: { msaaSamples: samplesOf(givenPreset.render.msaaSamples) }
  };
  // The scene pass and the additive pass that borrows its depth are one unit: a feature that needs MRT `emissive`
  // replaces the unit (ADR 0018 Decision 5), and the replaced one is disposed after a frame has drawn the new graph.
  let additiveActive = false;
  /** How often the pipeline reads the sky SH's projection count, frames: a probe rebake waits at most this long. */
  const SKY_SH_POLL_FRAMES = 16;

  /** Builds the scene pass (with MRT `emissive` when asked) and the additive pass over it. */
  const buildScene = (emissive: boolean) => {
    const feature = FEATURES.scene.create(
      { camera, scene },
      { ...preset.render, emissive }
    );
    const additive = createAdditivePass({
      camera,
      samples: preset.render.msaaSamples,
      scene,
      scenePass: feature.scenePass
    });

    additive.setActive(additiveActive);

    return { additive, feature };
  };
  const chain = buildScene(false);
  let bloom: ReturnType<typeof FEATURES.bloom.create> | undefined;
  /** Instances replaced by a switch, freed once the next frame has drawn. */
  let retired: { readonly dispose: () => void }[] = [];
  // Match worlds prepare this uniform before warm-up. Other render-kit scenes can use the scene colour directly.
  let exactAdditive: undefined | UniformNode<'bool'>;

  const context: StageContext = {
    camera,
    lighting,
    /** The pass of the current scene unit, which a feature switch may replace. */
    get scenePass() {
      return chain.feature.scenePass;
    }
  };
  const outputFeature = FEATURES.output.create(
    (color, toneMapping, colorSpace) =>
      renderOutput(color, toneMapping, colorSpace),
    preset.output
  );
  const output = outputFeature.output;
  // The scene's overlay layers, composited over the encoded frame in the output pass (T-374): a hidden layer costs a
  // select of a 1x1 texture, and every scene has the same graph, so two scenes with one preset still draw alike.
  const overlays = createOverlayLayers();
  const stages = createStageList<Node, StageContext>();
  // The `lighting` seam (ADR 0050 Decision 4): features that feed the scene pass's materials. Empty in Classic, so the
  // pass keeps `contextNode = null` and draws exactly as before.
  const contributions = createLightingContributions();
  // The frame backbone (T-453, frame.md "The frame backbone as built"): the pieces a resolved setting consumes, none in
  // Classic. Features read their texture nodes from `inputs` by name.
  const inputs = createFrameInputs<Node>();
  let frame: FrameSetup = CLASSIC_FRAME;
  let prePass: ReturnType<typeof prePassFeature.create> | undefined;
  let pyramid: ReturnType<typeof depthPyramidFeature.create> | undefined;
  // The sun's real-time shadow (T-454): none in Classic. Its tuning is the `shadows` lever group's live record.
  let sunShadows: SunShadows | undefined;
  let shadowParams: SunShadowParams | undefined;
  const shadowTuning: ShadowTuning = { ...shadowLevers.defaults };
  // The Modern sky and clouds (T-460): none in Classic. The scene writes `skyFrame` each frame and `setSkyHost` once.
  let clouds: Clouds | undefined;
  let skyHost: SkyHost = DEFAULT_SKY_HOST;
  const skyFrame = createSkyFrame();
  /** The debug view of a frame input (`frame.view`; development and debug builds only). */
  const view = { level: 0, stretch: 20, view: 'off' as FrameView };
  // The resolve and the render scale (T-456, temporal-aa.md and dynamic-resolution.md "As built"): no stage, four
  // samples and scale 1 in Classic, so the Classic graph and frame are unchanged.
  let resolveSetup: ResolveSetup = {
    ...CLASSIC_RESOLVE,
    msaaSamples: preset.render.msaaSamples
  };
  let resolve: Resolve | undefined;
  let resolveTunables: ResolveTunables = DEFAULT_TUNABLES;
  let renderScale = 1;
  const resolution = createDynamicResolution({
    gpuMs: inspectorGpuSample(renderer),
    /** The page's monotonic clock. */
    now: () => performance.now()
  });
  const pipeline = new RenderPipeline(renderer);
  // The water and material reflections (T-459): nothing in Classic; a level's instance is retired like any feature.
  const reflections = createReflections(
    {
      camera,
      inputs,
      renderer,
      scene,
      /** The current scene pass. */
      scenePass: () => chain.feature.scenePass
    },
    (old) => {
      retired.push(old);
    }
  );
  // The Modern liquids (T-461): nothing in Classic; a level's instance is retired like any feature.
  const liquids = createLiquids(
    { camera, inputs, renderer, sun: lighting.sun },
    (old) => {
      retired.push(old);
    }
  );
  // The Modern sky's SH projections seen so far, and the frames since the last look (T-450 wave-B fix).
  let skyShRuns = 0;
  let skyShPoll = 0;
  // The Modern volumetrics (T-462): the volumetric shadow map, the shafts stage and the fog volume; nothing in Classic.
  const volumetrics = createVolumetrics(
    {
      camera,
      /** The frame clock and the drawn wind the scene writes. */
      clock: () => skyFrame,
      /** The fog's layer uniforms. */
      fog: () => fogUniforms,
      /** The pre-pass depth texture node (`prePassDepth`), when mounted (T-541 ground fog). */
      prePassDepth: () => inputs.get('prePassDepth') as TextureNode | undefined,
      /** Rebuilds the graph: the scene stage composites the shafts. */
      rebuild: () => {
        rebuild();
      },
      renderer,
      scene,
      sun: lighting.sun
    },
    (old) => {
      retired.push(old);
    }
  );
  // Texture filtering (T-465): nothing in Classic; a Modern level re-samples the scene's mipmapped world textures.
  const textureFiltering = createTextureFiltering({
    /** Read when a level is applied (r187 `Renderer.getMaxAnisotropy`; 16 on WebGPU). */
    maxAnisotropy: () => renderer.getMaxAnisotropy(),
    scene
  });
  // The Modern particle path and the map's weather (T-465): nothing in Classic. Its stamps go to the liquids' ripples.
  const [ambientLight] = lighting.objects as unknown as [
    undefined | { color: Color; intensity: number }
  ];
  const particles = createParticles({
    /** Adds the weather's stage and rebuilds the graph. */
    addStage: (stage) => {
      const failure = stages.add(stage);

      if (failure === undefined) rebuild();

      return failure;
    },
    ambient: ambientLight ?? { color: new Color(0, 0, 0), intensity: 1 },
    camera: camera as PerspectiveCamera,
    inputs,
    // The local lights' submissions: the strike flashes take their reserved `lightning` slots (T-463).
    localLights: lighting.localLights,
    /** Removes the weather's stage and rebuilds the graph. */
    removeStage: (id) => {
      const failure = stages.remove(id);

      if (failure === undefined) rebuild();

      return failure;
    },
    renderer,
    scene,
    /** A raindrop's ripple into the liquids' ripple field (false without one). */
    stamp: (x, z, radius, strength) => liquids.stamp(x, z, radius, strength),
    sunColour:
      (lighting.sun as undefined | { color?: Color })?.color ??
      new Color(1, 1, 1)
  });
  // The Modern ambient (T-458): sky ambient, static BVH, sky visibility, static sun shadow, screen-space AO and the
  // lighting rebake scheduler, all on the `lighting` seam. Builds nothing until a resolved mix asks (`setAmbient`).
  const ambient = createAmbient({
    /** Adds a contribution and rebuilds the graph. */
    addLighting: (contribution) => {
      const failure = contributions.add(contribution);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    camera,
    /** A frame input the ambient reads. */
    input: (name) => inputs.require(name),
    lighting,
    /** Drops a contribution and rebuilds the graph. */
    removeLighting: (id) => {
      const failure = contributions.remove(id);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    renderer,
    /** The scene pass's colour: last frame's while the bounce draws, before the scene pass (T-463). */
    sceneColour: () => chain.feature.scenePass.getTextureNode('output'),
    /** The scene pass's last-frame colour, for the screen-space bounce (T-464); r187 keeps it once asked. */
    sceneHistory: () =>
      chain.feature.scenePass.getPreviousTextureNode('output'),
    /** The Modern sky's SH projections so far (read every `SKY_SH_POLL_FRAMES` frames: `describe` makes an object). */
    skyShRuns: () => skyShRuns
  });

  // The Modern local lights (T-463, lighting-shadows.md "Local lights as built"): the pool at Shadow quality `low`, the
  // light buffer above it, nothing at `classic`. They read the scene lighting's submission sink each frame.
  const localLights = createLocalLights({
    /** Adds the light buffer's contribution and rebuilds the graph. */
    addLighting: (contribution) => {
      const failure = contributions.add(contribution);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    camera,
    /** A frame input the light buffer reads. */
    input: (name) => inputs.require(name),
    /** Drops the contribution and rebuilds the graph. */
    removeLighting: (id) => {
      const failure = contributions.remove(id);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    scene,
    sink: lighting.localLights
  });

  // The output stage is explicit: `outputColorTransform = false` leaves the tone mapping and the encode to the
  // `output` stage, so a stage in the `display` slot sees display-referred values.
  pipeline.outputColorTransform = false;
  stages.add({
    ...chain.feature.stage,
    /** The scene pass, with the additive particles composited onto it while the exact accumulation is on. */
    build: () => {
      // The `medium` light shafts on the scene's colour, before the additive particles and the resolve (T-462).
      const color = volumetrics.composite(
        chain.feature.stage.build(),
        chain.feature.scenePass
      );

      if (exactAdditive === undefined) return color;
      return select(
        exactAdditive,
        chain.additive.composite(
          color,
          frame.lightingModel === 'realtime'
        ) as Node<'vec4'>,
        color as Node<'vec4'>
      );
    }
  });
  // The overlay layers are composited over the frame after the `display` slot (T-457), so no display effect (grade,
  // spatial AA, lens) bends the canvas HUD; with no display stage this is the graph it was.
  stages.add(outputFeature.stage);

  /** The inputs a debug view reads, from the built pieces. */
  const viewInputs = (): FrameViewInputs => ({
    ...(inputs.get('emissive') === undefined
      ? {}
      : { emissive: inputs.get('emissive') as FrameViewInputs['emissive'] }),
    ...(localLights.input() === undefined
      ? {}
      : { localLights: localLights.input() }),
    ...(inputs.get('particleEmissive') === undefined
      ? {}
      : {
          particleEmissive: inputs.get(
            'particleEmissive'
          ) as FrameViewInputs['particleEmissive']
        }),
    ...(prePass === undefined
      ? {}
      : {
          linearDepth: prePass.prePass.getLinearDepthNode(),
          prePassNormal: prePass.inputs.normal
        }),
    ...(pyramid === undefined ? {} : { pyramid: pyramid.input }),
    ...(frame.velocity
      ? {
          velocity: chain.feature.scenePass.getTextureNode('velocity')
        }
      : {})
  });
  /**
   * The `frame-view` stage: the chosen buffer over the whole frame, or the frame when its input is not built. The frame
   * stays in the graph (added times zero), so the scene pass still draws and the Inspector times the whole frame.
   */
  const viewStage: PipelineStage = {
    /** The view's colour node, or the frame unchanged. */
    build: (color: Node) => {
      const shown =
        view.view === 'off'
          ? undefined
          : frameViewNode(view.view, viewInputs(), view);

      return shown === undefined
        ? color
        : vec4(shown.rgb.add((color as Node<'vec4'>).rgb.mul(0)), 1);
    },
    enabled: true,
    id: 'frame-view',
    // Last of the display slot (lens-effects.md, "Reasoning").
    order: 20,
    slot: 'display'
  };
  // The output and lens part of the frame (T-457, T-517, lens-effects.md): what `setLens` built, none in Classic.
  let lens: LensSetup = CLASSIC_LENS;
  let modernOutput: ReturnType<typeof createModernOutput> | undefined;
  let modernGrade: ReturnType<typeof createModernGrade> | undefined;
  let customGrade: CustomGradeLut | undefined;
  const lensStages = new Map<string, LensStage>();
  /** The motion blur amount and the lens flags the built stages read live. */
  const motionAmount = { value: 0 };
  const lensFlags = { aberration: false, distortion: false };
  /** The camera's aspect for the lens's round radius. */
  const aspect = {
    /** The camera's width over height (a perspective camera's `aspect`). */
    get value() {
      return (camera as Camera & { readonly aspect?: number }).aspect ?? 1;
    }
  };
  /** Takes a lens stage out of the list and frees it after the next frame. */
  const dropLensStage = (id: 'dof' | 'lens' | 'motion-blur') => {
    const old = lensStages.get(id);

    if (old === undefined) return;
    stages.remove(id);
    retired.push(old);
    lensStages.delete(id);
  };
  /** Adds a lens stage to its slot. */
  const addLensStage = (stage: LensStage) => {
    stages.add({ ...stage, enabled: true });
    lensStages.set(stage.id, stage);
  };

  /**
   * Applies a render scale at a frame boundary (dynamic-resolution.md, "As built"): the scene pass and the additive pass
   * that shares its depth, the pre-pass at its own scale of it, and the stage's scaled targets. Each distinct scale
   * reallocates those targets (r187 `PassNode.setSize`), so it changes only between steps.
   */
  // spec: docs/modern-rendering/dynamic-resolution.md#as-built-t-456
  const applyScale = (next: number) => {
    renderScale = next;
    chain.feature.scenePass.setResolutionScale(next);
    chain.additive.setScaleAndSamples(next, resolveSetup.msaaSamples);
    if (prePass !== undefined && frame.prePassScale !== null) {
      prePass.update({ scale: frame.prePassScale * next });
    }
    resolve?.setScale(next);
  };

  /** Replaces the resolve stage for the current setup (or removes it); the old one is freed after a frame. */
  const buildResolve = () => {
    if (resolve !== undefined) {
      stages.remove(resolve.stage.id);
      retired.push(resolve);
      resolve = undefined;
    }

    if (hasResolveStage(resolveSetup)) {
      resolve = createResolve(
        {
          camera,
          /** The current scene pass. */
          scenePass: () => chain.feature.scenePass
        },
        resolveSetup,
        resolveTunables
      );
      resolve.setScale(renderScale);
      stages.add(resolve.stage);
    }
  };

  let graphRevision = 0;
  let lastRebuildAt = 0;

  /** Rebuilds the output node from the enabled stages and tells the pipeline to compile it again. */
  const rebuild = () => {
    if (DEBUG_BUILD) {
      graphRevision += 1;
      lastRebuildAt = performance.now();
    }
    pipeline.outputNode = overlays.composite(
      stages.compose(chain.feature.scenePass, context) as Node<'vec4'>
    );
    pipeline.needsUpdate = true;
  };

  /** Puts the merged contributions on the scene pass (or none), and asks it to rebuild its merged context. */
  const applyLighting = () => {
    const merged = contributions.merge();
    const scenePass = chain.feature.scenePass;

    scenePass.contextNode = merged === undefined ? null : contextNode(merged);
    // `PassNode._getContextNode` keys its cache on the pass's version (r187 `PassNode.js:973`).
    scenePass.needsUpdate = true;
  };

  rebuild();

  return {
    /**
     * Adds a `lighting` contribution to the scene pass's context, in its slot's order, and rebuilds the graph; a
     * duplicate id or a clashing context key is an error and changes nothing.
     */
    // spec: docs/modern-rendering/frame.md#how-features-plug-in
    addLighting: (contribution: LightingContribution) => {
      const failure = contributions.add(contribution);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    /** Adds a stage in its slot (disabled stages are left out of the graph); a duplicate id is an error. */
    addStage: (stage: PipelineStage) => {
      const failure = stages.add(stage);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    },
    /** The Modern ambient (T-458): its levers, frame check and description read it. */
    ambient,
    /** Builds the initial sky cube and lighting while the match is loading. */
    bakeInitial: async (signal: AbortSignal) => {
      const initialClouds = clouds;

      if (initialClouds !== undefined) {
        await initialClouds.ready;
        if (signal.aborted) return;

        lighting.syncLook();
        for (let face = 0; face < 6; face += 1) initialClouds.frame(skyFrame);
        skyShRuns = initialClouds.describe().shRuns;
      }

      await ambient.bakeInitial(signal);
    },
    /** What a test reads: the stages and slots, the scene target, the output settings, the fog and the lighting. */
    describe: () => ({
      features: {
        bloom:
          bloom === undefined
            ? { enabled: false }
            : { enabled: true, ...bloom.describe() }
      },
      fog: scene.fogNode?.isNode === true,
      lighting: lighting.describe(),
      mrt: Object.keys(chain.feature.scenePass.getMRT()?.outputNodes ?? {}),
      output: {
        bufferType: typeName(renderer.getOutputBufferType()),
        colorSpace: output.colorSpace,
        exposure: renderer.toneMappingExposure,
        toneMapping: TONE_MAPPING_NAMES[output.toneMapping]
      },
      sceneTarget: {
        colorSpace: chain.feature.scenePass.renderTarget.texture.colorSpace,
        depth: chain.feature.scenePass.renderTarget.depthTexture !== null,
        samples: chain.feature.scenePass.renderTarget.samples,
        type: typeName(chain.feature.scenePass.renderTarget.texture.type)
      },
      slots: [...STAGE_SLOTS],
      stages: stages.list(),
      // Only listed away from the Classic frame, so the Classic description is unchanged (T-453).
      ...(sameFrame(frame, CLASSIC_FRAME) && view.view === 'off'
        ? {}
        : {
            frame: {
              inputs: inputs.list(),
              lightingModel: frame.lightingModel,
              ...(prePass === undefined ? {} : { prePass: prePass.describe() }),
              ...(pyramid === undefined
                ? {}
                : { depthPyramid: pyramid.describe() }),
              velocity: frame.velocity,
              view: view.view
            }
          }),
      // Only listed away from the Classic resolve and scale, so the Classic description is unchanged (T-456).
      ...(graphKeyOf(resolveSetup) === graphKeyOf(CLASSIC_RESOLVE) &&
      resolveSetup.scaleMode === 'off' &&
      renderScale === 1
        ? {}
        : {
            resolve: {
              ...(resolve === undefined
                ? { stage: false }
                : { stage: true, ...resolve.describe() }),
              kind: resolveSetup.kind,
              renderScale,
              resolution: resolution.describe(),
              scenePassSize: {
                height: chain.feature.scenePass.renderTarget.height,
                width: chain.feature.scenePass.renderTarget.width
              },
              tunables: resolveTunables
            }
          }),
      // Only listed while built, so the Classic description is unchanged (T-454).
      ...(sunShadows === undefined ? {} : { shadows: sunShadows.describe() }),
      // Only listed while built, so the Classic description is unchanged (T-459).
      ...(reflections.active() ? { reflections: reflections.describe() } : {}),
      // Only listed while built, so the Classic description is unchanged (T-461).
      ...(liquids.active() ? { liquids: liquids.describe() } : {}),
      // Only listed while built, so the Classic description is unchanged (T-462).
      ...(volumetrics.active() ? { volumetrics: volumetrics.describe() } : {}),
      // Only listed while a Modern level is on, so the Classic description is unchanged (T-465).
      // Only listed while a Modern level is on, so the Classic description is unchanged (T-465).
      ...(particles.describe().level === 'classic'
        ? {}
        : { particles: particles.describe() }),
      ...(textureFiltering.describe().filter === 'classic'
        ? {}
        : { textureFiltering: textureFiltering.describe() }),
      // Only listed while built, so the Classic description is unchanged (T-458).
      ...(ambient.describe().model === null
        ? {}
        : { ambient: ambient.describe() }),
      // Only listed while built, so the Classic description is unchanged (T-460).
      ...(clouds === undefined ? {} : { clouds: clouds.describe() }),
      // Only listed while built, so the Classic description is unchanged (T-463).
      ...(localLights.params() === undefined
        ? {}
        : { localLights: localLights.describe() }),
      // Only listed away from the Classic output and lens, so the Classic description is unchanged (T-457).
      ...(sameLens(lens, CLASSIC_LENS) ? {} : { lens: { ...lens } }),
      // Only listed once something contributes, so the Classic description is unchanged (ADR 0050 Decision 4).
      ...(contributions.list().length > 0
        ? { lightingContributions: contributions.list() }
        : {})
    }),
    /** Frees the pass target, the pipeline quad and the stage nodes. */
    dispose: () => {
      reflections.dispose();
      liquids.dispose();
      volumetrics.dispose();
      textureFiltering.dispose();
      particles.dispose();
      pipeline.dispose();
      ambient.dispose();
      for (const old of retired) old.dispose();
      retired = [];
      bloom?.dispose();
      setModernEffectLook(false);
      setShapeEmissionLevel('classic');
      sunShadows?.detach();
      sunShadows?.dispose();
      clouds?.dispose();
      localLights.dispose();
      resolve?.dispose();
      for (const stage of lensStages.values()) stage.dispose();
      modernGrade?.dispose();
      pyramid?.dispose();
      prePass?.dispose();
      chain.additive.dispose();
      chain.feature.dispose();
      outputFeature.dispose();
      overlays.dispose();
    },
    /**
     * Dresses the Modern particle layers in the scene now (`particles.dressNow`), before a warm-up draws them (T-552).
     */
    dressParticles: () => {
      particles.dressNow();
    },
    /** The frame inputs registry: the texture nodes of the built pieces, by name (frame.md, "The frame backbone"). */
    frameInputs: inputs,
    /** The frame setup built now. */
    frameSetup: () => frame,
    /**
     * How many times the output graph was rebuilt and when the last rebuild ran (debug builds only; zeros in production).
     * Kept out of `describe`, whose result two page loads must report equal (Classic row 10).
     */
    graphHistory: () => ({ graphRevision, lastRebuildAt }),
    /**
     * The liquids feature (T-461): a scene attaches its water, acid and lava blocks (`attach`, returns the detach);
     * `stamp` adds a ripple from a presentation event; `describe` reads the level built now.
     */
    liquids: {
      attach: liquids.attach,
      cascades: liquids.cascades,
      describe: liquids.describe,
      stamp: liquids.stamp
    },
    /** The Modern local lights (T-463): their statics, description and frame check read it. */
    localLights,
    /** Draws the frame: the scene pass, the enabled stages, the output transform. Into the current render target. */
    /** The overlay layers the output stage composites (`overlay-layers.ts`). */
    overlays,
    /** Live resources each feature instance owns, by feature id (ADR 0018 Decision 5, `resources().features`). */
    ownedResources: () => ({
      bloom: bloom?.ownedResources() ?? 0,
      output: outputFeature.ownedResources(),
      scene: chain.feature.ownedResources(),
      // Listed only while built, so the Classic record is unchanged (T-453).
      ...(prePass === undefined
        ? {}
        : { 'pre-pass': prePass.ownedResources() }),
      ...(pyramid === undefined
        ? {}
        : { 'depth-pyramid': pyramid.ownedResources() }),
      ...(resolve === undefined ? {} : { resolve: resolve.ownedResources() }),
      ...(sunShadows === undefined
        ? {}
        : { 'sun-shadows': sunShadows.ownedResources() }),
      ...(reflections.active()
        ? { reflections: reflections.ownedResources() }
        : {}),
      ...(liquids.active() ? { liquids: liquids.ownedResources() } : {}),
      ...(volumetrics.active()
        ? { volumetrics: volumetrics.ownedResources() }
        : {}),
      ...(particles.ownedResources() === 0
        ? {}
        : { particles: particles.ownedResources() }),
      ...(ambient.ownedResources() === 0
        ? {}
        : { ambient: ambient.ownedResources() }),
      ...(clouds === undefined ? {} : { clouds: clouds.ownedResources() }),
      // Listed only while built, so the Classic record is unchanged (T-463).
      ...(localLights.params() === undefined
        ? {}
        : { 'local-lights': localLights.ownedResources() }),
      // Listed only while built, so the Classic record is unchanged (T-457, T-517).
      ...(modernGrade === undefined
        ? {}
        : { grade: modernGrade.ownedResources() }),
      ...Object.fromEntries(
        [...lensStages.values()].map((stage) => [
          stage.id,
          stage.ownedResources()
        ])
      )
    }),
    /**
     * The liquids feature (T-461): a scene attaches its water, acid and lava blocks (`attach`, returns the detach);
     * `stamp` adds a ripple from a presentation event; `describe` reads the level built now.
     */
    /** The particle feature (T-465): a scene hands it the map's rain (`attachRain`, returns the detach). */
    particles: {
      attachRain: particles.attachRain,
      attachSnow: particles.attachSnow,
      attachStorm: particles.attachStorm,
      describe: particles.describe,
      setFogGainHook: particles.setFogGainHook
    },
    /**
     * The reflection feature (T-459): a scene attaches its liquid surfaces and sky objects (`attach`, returns the
     * detach); `describe` reads the level built now.
     */
    reflections: {
      attach: reflections.attach,
      describe: reflections.describe,
      /** The live `reflections` tuning the built level reads (the levers write the same record). */
      tuning: () => reflectionTuning
    },
    /** Drops a `lighting` contribution and rebuilds the graph; an unknown id is an error. */
    removeLighting: (id: string) => {
      const failure = contributions.remove(id);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    /** Drops an optional stage and rebuilds the output node; a required stage or an unknown id is an error. */
    removeStage: (id: string) => {
      const failure = stages.remove(id);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    },
    /** Renders the frame through the stages (the overlay layers included). */
    render: () => {
      // The render scale for this frame, from the last frames' samples (Off and Classic: always 1, nothing read).
      const nextScale = resolution.frame();

      if (nextScale !== renderScale) applyScale(nextScale);
      // One pre-pass draw a frame, shared by the top-level draws below and the frame's graph (T-463, `pre-pass.ts`).
      prePass?.markFresh();
      prePass?.drawNow(renderer);
      // The sky and clouds advance before the scene pass reads them (T-460): bakes on a change, one cube face.
      clouds?.frame(skyFrame);
      // The Modern foliage sway follows the drawn wind (`world/foliage-wind.ts`); any Classic-only frame keeps it still.
      stepFoliageWind(
        skyFrame,
        clouds !== undefined || !sameFrame(frame, CLASSIC_FRAME)
      );
      // The sky SH's projections, polled for the ambient's probe rebake (T-450 wave-B fix; `skyShRuns` above).
      skyShPoll += 1;
      if (clouds !== undefined && skyShPoll >= SKY_SH_POLL_FRAMES) {
        skyShPoll = 0;
        skyShRuns = clouds.describe().shRuns;
      }
      // The top-level draws that read last frame's scene colour run before the scene pass is marked fresh, so reading it
      // never draws the scene; none of them runs nested in the scene pass (T-463, lighting-shadows.md "Local lights as
      // built"): the reflection march and sky cube (T-459), the screen-space bounce (T-464).
      reflections.beforeFrame();
      ambient.beforeFrame();
      // One scene draw per pipeline render, whatever reads the pass (T-457, `scene-pass.ts` `markFresh`).
      chain.feature.markFresh();
      chain.additive.markFresh();
      // The ambient's frame (T-458): change events, the rebake scheduler's chunks and blend; nothing in Classic.
      // The Modern sun look first, so the ambient's change polling and per-map grade see this frame's look (T-467, T-517).
      lighting.syncLook();
      modernGrade?.sync();
      ambient.frame();
      // The local lights' frame (T-463): the steal rule over this frame's submissions; Classic only clears the sink.
      localLights.frame();
      // The light buffer is drawn here, outside the scene pass, which reads the drawn texture (T-463).
      localLights.draw(renderer);
      // The liquids' compute jobs (T-461): the FFT cascades and the ripple steps, before the scene pass reads them.
      // The match's water splashes into the ripple field (T-465): refused, and dropped, without a Modern one.
      rippleEvents.drain(liquids.stamp);
      liquids.frame();
      // Texture filtering's sweep for new materials, every 60 frames under a Modern level (T-465); nothing in Classic.
      textureFiltering.frame();
      // The Modern particles' sparks, flash lift, rain sheets and ripple stamps (T-465); nothing in Classic.
      particles.frame();
      // The additive pass at half resolution while the particles fade against the depth (T-450 final validator).
      chain.additive.setHalf(
        exactAdditive?.value === true && particles.halfAdditive()
      );
      // The volumetrics (T-462): real placed lamps and lava (T-463 static emitters excluding self-lit signs, T-517 Part
      // F; read only at `ultra`), the volumetric shadow map when due, then the fog volume's inject and integrate.
      volumetrics.setLamps(localLights.volumeStatics());
      // The storm's lightning in the volume (`weather.flashInFogVolume`), from the particles' frame above (T-465).
      volumetrics.readFlashes(particles.flashes);
      volumetrics.frame();
      // The contact shadow pass draws here, before the scene pass and never nested in it (T-454 attempt 2).
      sunShadows?.beforeFrame(renderer);
      // A frame that throws inside a pass skips that pass's restore of the render target; without this every later
      // frame draws its output into the pass's own target and the canvas stays blank (T-454 attempt 2).
      const target = renderer.getRenderTarget();

      try {
        pipeline.render();
      } finally {
        if (renderer.getRenderTarget() !== target)
          renderer.setRenderTarget(target);
      }
      // The replaced instances are freed only after a frame drew the new graph (ADR 0018 Decision 5).
      if (retired.length > 0) {
        for (const old of retired) old.dispose();
        retired = [];
      }
    },
    /** The run-time render scale (modes, controller, trace); the `dynamicResolution` levers drive its debug values. */
    resolution,
    /** Whether any additive particle is alive this frame; the accumulation pass is skipped while none is (ADR 0022). */
    setAdditiveActive: (alive: boolean) => {
      additiveActive = alive;
      chain.additive.setActive(alive);
    },
    /** Applies the Modern ambient a resolved mix asks for (T-458, `ambientSetupOf`); `undefined` builds none. */
    setAmbient: ambient.set,
    /**
     * Builds, keeps or drops the Modern sky and clouds (T-460) for a resolved Clouds quality level, at a frame boundary.
     * The same technique is live; another one replaces them, the replaced ones (and their `lighting` contribution) leave
     * now and are disposed after the next frame (ADR 0018 Decision 5). `undefined` (Classic) puts the painted sky back.
     */
    // spec: docs/modern-rendering/clouds.md#wiring-into-the-match
    setClouds: (next: CloudsParams | undefined) => {
      if (next === undefined && clouds === undefined) return undefined;

      if (
        next !== undefined &&
        clouds !== undefined &&
        !cloudsNeedRebuild(clouds.params(), next)
      ) {
        return clouds.update(next);
      }

      if (clouds !== undefined) {
        const old = clouds;

        contributions.remove(old.contribution.id);
        inputs.delete('skyCube');
        inputs.delete('skySH');
        retired.push(old);
        clouds = undefined;
      }

      if (next !== undefined) {
        clouds = createClouds(
          { camera, host: skyHost, renderer, scene, sun: lighting.sun },
          next
        );
        contributions.add(clouds.contribution);
        inputs.set('skyCube', cubeTexture(clouds.cubeTexture));
        inputs.set('skySH', clouds.skySh);
      }

      // The volumetrics' sun visibility takes the new cloud shadow (T-462): their passes rebuild, not their volumes.
      volumetrics.setCloudShadow(clouds?.shadowAt);
      applyLighting();
      rebuild();

      return undefined;
    },
    /**
     * Debug look development only (`features/tone-grade.ts`): sets or clears a loaded `.cube` LUT override handed to
     * the shipped Modern `display`-slot grade (ADR 0051 Amendment 2, T-517).
     */
    setCustomGrade: (lut: CustomGradeLut | undefined) => {
      customGrade = lut;
      modernGrade?.setCustom(lut);
    },
    /** Turns the additive particles' exact accumulation on or off through its uniform (ADR 0022). */
    setExactAdditive: (enabled: boolean) => {
      if (exactAdditive === undefined) {
        exactAdditive = uniform(enabled);
        rebuild();
      } else exactAdditive.value = enabled;
    },
    /**
     * Applies a preset's features at a frame boundary (ADR 0018 Decision 1.4). Bloom on builds a scene pass with MRT
     * `emissive`, the bloom stage over it and swaps the graph; bloom off removes the stage and puts back a plain scene
     * pass. The replaced instances are disposed after the next frame. A value change only writes the live values.
     */
    setFeatures: (features: { readonly bloom?: BloomParams }) => {
      if (features.bloom !== undefined && bloom !== undefined) {
        return bloom.update(features.bloom);
      }

      if (features.bloom === undefined && bloom === undefined) {
        return undefined;
      }

      const previousBloom = bloom;

      if (features.bloom === undefined) {
        const failure = stages.remove('bloom');

        if (failure !== undefined) {
          return failure;
        }

        bloom = undefined;
        // The graph no longer reads the emissive attachment: drop it before the next draw.
        chain.feature.setEmissive(false);
        setModernEffectLook(false);
        inputs.delete('emissive');
        inputs.delete('particleEmissive');
        // The render objects three built for the MRT context go once a Classic frame has drawn (ADR 0018 Decision 5).
        retired.push({
          /** Frees the render objects of the MRT `emissive` context. */
          dispose: () => {
            chain.feature.releaseEmissiveVariants(renderer);
          }
        });
      } else {
        chain.feature.setEmissive(true);
        setModernEffectLook(true);
        inputs.set(
          'emissive',
          chain.feature.scenePass.getTextureNode('emissive')
        );
        inputs.set('particleEmissive', chain.additive.sum());
        // spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
        // Bloom blurs the scene's emissive plus the additive particles' (pitfall 3): an emitting particle in the exact
        // accumulation (ADR 0022) is outside the scene pass's MRT.
        bloom = FEATURES.bloom.create(
          {
            // The soft knee keeps a pile of emitters from washing the frame white (`emissive.knee`, T-463).
            emissive: softKnee(
              chain.feature.scenePass
                .getTextureNode('emissive')
                .add(chain.additive.bloomInput())
            )
          },
          features.bloom
        );
        const failure = stages.add(bloom.stage);

        if (failure !== undefined) {
          bloom.dispose();
          bloom = previousBloom;
          chain.feature.setEmissive(previousBloom !== undefined);
          setModernEffectLook(previousBloom !== undefined);
          if (previousBloom === undefined) {
            inputs.delete('emissive');
            inputs.delete('particleEmissive');
          }

          return failure;
        }
      }

      if (previousBloom !== undefined) retired.push(previousBloom);
      rebuild();

      return undefined;
    },
    /**
     * Builds the frame backbone a resolved mix asks for (T-453), at a frame boundary: the lighting model of every
     * material, MRT `velocity`, the pre-pass at its scale and the depth pyramid over it. Each piece is created only
     * when asked for; a dropped one leaves the graph now and is disposed (its render objects released) after the next
     * frame has drawn without it (ADR 0018 Decision 5). The same setup changes nothing, so all-classic builds nothing.
     */
    // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
    setFrame: (next: FrameSetup) => {
      if (next.depthPyramid && next.prePassScale === null) {
        return new Error('the depth pyramid needs the pre-pass');
      }

      if (sameFrame(next, frame)) return undefined;

      const previous = frame;

      frame = next;
      lighting.setModel(next.lightingModel);

      if (next.velocity !== previous.velocity) {
        chain.feature.setVelocity(next.velocity);
        // Screen-anchored HUD draws write zero motion while velocity is written (T-457, `hud-velocity.ts`).
        setVelocityWritten(next.velocity);
        if (next.velocity) {
          inputs.set(
            'velocity',
            chain.feature.scenePass.getTextureNode('velocity')
          );
        } else {
          inputs.delete('velocity');
          retired.push({
            /** Frees the render objects of the MRT `velocity` context. */
            dispose: () => {
              chain.feature.releaseVariants(renderer);
            }
          });
        }
      }

      // The pyramid goes before the pre-pass it reads, and comes after it.
      if (pyramid !== undefined && !next.depthPyramid) {
        retired.push(pyramid);
        pyramid = undefined;
        inputs.delete('depthPyramid');
      }

      if (prePass !== undefined && next.prePassScale === null) {
        const old = prePass;

        retired.push({
          /** Frees the pass and the render objects of its context. */
          dispose: () => {
            old.dispose();
            old.releaseVariants(renderer);
          }
        });
        prePass = undefined;
        inputs.delete('prePassDepth');
        inputs.delete('prePassNormal');
      } else if (prePass !== undefined && next.prePassScale !== null) {
        prePass.update({ scale: next.prePassScale * renderScale });
      } else if (next.prePassScale !== null) {
        prePass = prePassFeature.create(
          { camera, scene },
          { scale: next.prePassScale * renderScale }
        );
        inputs.set('prePassDepth', prePass.inputs.depth);
        inputs.set('prePassNormal', prePass.inputs.normal);
      }

      if (pyramid === undefined && next.depthPyramid && prePass !== undefined) {
        pyramid = depthPyramidFeature.create({ prePass: prePass.prePass });
        inputs.set('depthPyramid', pyramid.input);
      }

      rebuild();

      return undefined;
    },
    /**
     * Development and debug builds only (`frame.view`, T-453): shows one frame input over the whole frame (`off` draws
     * the frame), `level` picking the pyramid level. A view whose input is not built is an error and changes nothing.
     */
    setFrameView: (next: {
      readonly level?: number;
      readonly stretch?: number;
      readonly view: FrameView;
    }) => {
      if (
        next.view !== 'off' &&
        viewInputs()[VIEW_INPUT[next.view]] === undefined
      ) {
        return new Error(
          `frame view ${next.view} needs ${VIEW_INPUT[next.view]}, which no resolved setting builds now`
        );
      }

      const wasOff = view.view === 'off';

      view.view = next.view;
      view.level = Math.max(0, Math.floor(next.level ?? view.level));
      view.stretch = next.stretch ?? view.stretch;

      if (wasOff && next.view !== 'off') {
        const failure = stages.add(viewStage);

        if (failure !== undefined) return failure;
      } else if (!wasOff && next.view === 'off') {
        const failure = stages.remove(viewStage.id);

        if (failure !== undefined) return failure;
      }

      rebuild();

      return undefined;
    },
    /**
     * Builds the output transform and the lens stages a resolved mix asks for (T-457, lens-effects.md), at a frame
     * boundary after `setFrame`: the Modern curve in the `output` stage, depth of field and motion blur in the
     * `resolve` slot, the lens in `display`. A changed technique replaces its stage (the old one is freed after the next
     * frame); a live value (the motion blur amount, the lens flags) only writes its uniform. The same setup changes
     * nothing, so all-classic builds nothing. Motion blur needs the frame's `velocity` input.
     */
    // spec: docs/modern-rendering/lens-effects.md
    setLens: (next: LensSetup) => {
      if (next.motionBlur > 0 && inputs.get('velocity') === undefined) {
        return new Error(
          'motion blur needs the velocity frame input, which the frame setup has not built'
        );
      }

      if (sameLens(next, lens)) return undefined;

      const previous = lens;

      lens = next;

      if (next.output !== previous.output) {
        if (next.output === 'modern') {
          modernOutput ??= createModernOutput();
          if (modernGrade === undefined) {
            modernGrade = createModernGrade();
            if (customGrade !== undefined) modernGrade.setCustom(customGrade);
            stages.add(modernGrade.stage);
          }
        } else if (modernGrade !== undefined) {
          stages.remove(modernGrade.stage.id);
          retired.push(modernGrade);
          modernGrade = undefined;
        }
        output.modern = next.output === 'modern' ? modernOutput : undefined;
      }

      if (
        next.dof?.kind !== previous.dof?.kind ||
        next.dof?.scale !== previous.dof?.scale
      ) {
        dropLensStage('dof');
        if (next.dof !== null) {
          addLensStage(
            createDofStage(
              {
                camera: camera as Camera & { readonly far: number },
                /** The current scene pass's view Z. */
                viewZ: () => chain.feature.scenePass.getViewZNode()
              },
              next.dof
            )
          );
        }
      }

      motionAmount.value = next.motionBlur;
      if (next.motionBlur > 0 && !lensStages.has('motion-blur')) {
        const velocity = inputs.get('velocity');

        if (velocity !== undefined) {
          addLensStage(createMotionBlurStage(velocity, motionAmount));
        }
      } else if (next.motionBlur === 0) {
        dropLensStage('motion-blur');
      }

      lensFlags.aberration = next.aberration;
      lensFlags.distortion = next.distortion;
      if ((next.aberration || next.distortion) && !lensStages.has('lens')) {
        addLensStage(createLensStage(lensFlags, aspect));
      } else if (!next.aberration && !next.distortion) {
        dropLensStage('lens');
      }

      rebuild();

      return undefined;
    },
    /**
     * Builds the liquids of a resolved Liquid quality level (T-461) at a frame boundary, after `setFrame` (the refraction
     * reads its pre-pass depth when one is built): Classic sets no hook, any change builds the new level and retires the
     * old after a frame.
     */
    // spec: docs/modern-rendering/water.md#liquids-as-built-t-461
    setLiquids: (next: LiquidSetup) => liquids.set(next),
    /**
     * Builds, keeps or drops the Modern local lights (T-463) for a resolved Shadow quality level, at a frame boundary
     * after `setFrame` (the light buffer reads its pre-pass). A replaced path is freed after the next frame (ADR 0018
     * Decision 5); `undefined` (Classic) builds none.
     */
    // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
    setLocalLights: (next: LocalLightParams | undefined, level = 'classic') => {
      const result = localLights.set(next);

      if (result instanceof Error) return result;
      localLights.setStaticLevel(level);
      setShapeEmissionLevel(level);
      retired.push(...result);

      const buffer = localLights.input();

      if (buffer === undefined) inputs.delete('localLights');
      else inputs.set('localLights', buffer);

      return undefined;
    },
    /**
     * Dev inspector only: changes the `output` stage's tone mapping and output colour space, and rebuilds the graph.
     * ADR 0015 fixes the shipped values (identity, sRGB); this is how a look change is tried before its own ADR.
     */
    setOutput: (settings: {
      readonly colorSpace: ColorSpace;
      readonly toneMapping: ToneMapping;
    }) => {
      output.colorSpace = settings.colorSpace;
      output.toneMapping = settings.toneMapping;
      rebuild();
    },
    /**
     * Applies a Particle quality level (T-465) after `setFrame` (soft particles and splashes read its pre-pass depth):
     * `classic` puts every particle material and the map's own rain back; a level re-dresses the marked layers and
     * builds its sparks, rain parts and flash. The same level over the same pre-pass changes nothing.
     */
    // spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
    setParticles: (next: ParticleSetup) => particles.set(next),
    /**
     * Builds the water and material reflections of a resolved Reflection quality level (T-459) at a frame boundary,
     * after `setFrame` (the march reads the pre-pass and the pyramid it builds): Classic sets no hook, the step cap is
     * live, any other change builds the new level and retires the old after a frame.
     */
    // spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
    setReflections: (next: ReflectionSetup) => reflections.set(next),
    /**
     * Applies a resolved setup's resolve and render scale (T-456) at a frame boundary: the scene pass's samples (in place,
     * with the additive pass that shares its depth), the `resolve` stage when its graph changes (the old one freed after
     * a frame), the RCAS amount live, and the render-scale mode. The same setup changes nothing, so all-classic builds
     * nothing. Velocity is the frame backbone's (`setFrame`), which the resolver derives for the temporal family.
     */
    // spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
    setResolve: (
      asked: ResolveSetup,
      tunables: ResolveTunables = resolveTunables
    ) => {
      const next = multisample ? asked : { ...asked, msaaSamples: 0 };

      if (
        (next.kind === 'traa' || next.kind === 'taau') &&
        next.msaaSamples > 0
      ) {
        return new Error(
          `${next.kind} with MSAA draws the raw jittered frame (temporal-aa.md, "Pitfalls")`
        );
      }

      if (next.kind === 'traa' && next.scaleMode !== 'off') {
        return new Error(
          'traa cannot draw below output size: use taau (temporal-aa.md, "Modes")'
        );
      }

      const graphChanged =
        graphKeyOf(next) !== graphKeyOf(resolveSetup) ||
        tunables.currentWeight !== resolveTunables.currentWeight ||
        tunables.maxVelocityPixels !== resolveTunables.maxVelocityPixels;
      const samplesChanged = next.msaaSamples !== resolveSetup.msaaSamples;

      resolveSetup = next;
      resolveTunables = tunables;

      if (samplesChanged) {
        chain.feature.setSamples(next.msaaSamples);
        chain.additive.setScaleAndSamples(renderScale, next.msaaSamples);
      }

      if (graphChanged) {
        // A temporal node builds the scene pass's textures into every material that reads its result (r187
        // `TRAANode.js:420-424` `setup`), so with the pass's per-render update (`RENDER`, for a same-frame readback; specs
        // game/shell.md) the scene drew once more for each such pass, and its velocity read previous = current on the
        // second draw (`VelocityNode` keeps the previous matrix per render). The scene pass now draws once per pipeline
        // render for every reader (`scene-pass.ts` `markFresh`, T-457, which replaced T-456's switch to `FRAME` here);
        // the additive particle pass keeps the temporal family's once-per-frame switch.
        const once = next.kind === 'traa' || next.kind === 'taau';

        chain.additive.setOncePerFrame(once);
        buildResolve();
        rebuild();
      }

      resolve?.setSharpness(next.sharpness);
      resolution.configure(next);

      if (resolution.scale() !== renderScale) applyScale(resolution.scale());

      return undefined;
    },
    /**
     * Builds, updates or drops the sun's real-time shadow (T-454) for a resolved Shadow quality level, at a frame
     * boundary and after `setFrame` (contact shadows read the pre-pass depth it builds). The same level with a new
     * distance or contact scale is live; any other change replaces the cascades, and the replaced ones (and the contact
     * contribution) leave now and are disposed after the next frame (ADR 0018 Decision 5). `undefined` (Classic) turns
     * the renderer's shadow map and every caster off.
     */
    // spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
    setShadows: (next: SunShadowParams | undefined) => {
      if (next === undefined && sunShadows === undefined) return undefined;

      if (
        next !== undefined &&
        sunShadows !== undefined &&
        shadowParams !== undefined &&
        !shadowNeedsRebuild(shadowParams, next) &&
        (shadowParams.contactScale === null) === (next.contactScale === null)
      ) {
        shadowParams = next;
        sunShadows.update(next);

        return undefined;
      }

      const depth =
        next?.contactScale === null || next === undefined
          ? undefined
          : inputs.require('prePassDepth');

      if (depth instanceof Error) return depth;

      if (sunShadows !== undefined) {
        const old = sunShadows;

        if (old.contribution !== undefined)
          contributions.remove(old.contribution.id);
        old.detach();
        retired.push(old);
        sunShadows = undefined;
      }

      shadowParams = next;

      if (next === undefined) {
        lighting.setShadows(false);
      } else {
        sunShadows = createSunShadows(
          { camera, prePassDepth: depth, renderer, sun: lighting.sun },
          next,
          shadowTuning
        );
        // The renderer's shadow map, the sun and every registered caster and receiver (`scene-lighting.ts`).
        lighting.setShadows(true);
        if (sunShadows.contribution !== undefined)
          contributions.add(sunShadows.contribution);
      }

      applyLighting();
      rebuild();

      return undefined;
    },
    /** Writes tuning values (the `shadows` levers) and applies them to the built cascades, if any. */
    setShadowTuning: (values: Partial<ShadowTuning>) => {
      Object.assign(shadowTuning, values);
      sunShadows?.updateTuning();
    },
    /** Tells the sky about the scene's map once (its mission's horizon, sun and sky box); a built sky keeps its own. */
    setSkyHost: (host: SkyHost) => {
      skyHost = host;
    },
    /** Turns a stage on or off and rebuilds the output node; an unknown or required stage is an error. */
    setStage: (id: string, enabled: boolean) => {
      const failure = stages.setEnabled(id, enabled);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    },
    /** Registers the match's static world for the ambient's BVH and bakes (T-458); `undefined` forgets it. */
    setStaticWorld: ambient.setStaticWorld,
    /**
     * Applies a Texture filtering level (T-465): `classic` puts every texture's own sampling back, a Modern level gives
     * the scene's mipmapped world textures trilinear filtering and its anisotropy. The same level changes nothing.
     */
    // spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
    setTextureFiltering: (next: TextureFilterSetup): Error | undefined =>
      textureFiltering.set(next),
    /**
     * Debug look development only (`features/tone-grade.ts`): runs a transform on the linear colour inside the
     * `output` stage, before the encode, or removes it, and rebuilds the graph. ADR 0015 Decision 4 keeps the shipped
     * output at identity; this is how a tone curve is tried before its ADR.
     */
    setTone: (transform: ((color: Node) => Node) | undefined) => {
      if (transform !== output.transform) {
        output.transform = transform;
        rebuild();
      }
    },
    /** Builds the volumetrics a resolved Volumetrics level asks for (T-462, `volumetricsSetupOf`). */
    setVolumetrics: (next: VolumetricsSetup) => volumetrics.set(next),
    /** Development and debug builds (`shadows` levers): the sun shadow's live tuning, applied by `setShadowTuning`. */
    shadowTuning: (): Readonly<ShadowTuning> => shadowTuning,
    /** The record the scene writes each frame before `render`: the render clock and the gameplay wind (T-460). */
    skyFrame,
    /**
     * The volumetrics (T-462): the fog volume the fog reads, and the inputs other phases drive (lightning flashes,
     * local-light in-scatter sources, local fog volumes).
     */
    volumetrics: {
      describe: volumetrics.describe,
      setDisturbers: volumetrics.setDisturbers,
      setFlashes: volumetrics.setFlashes,
      setGroundFogTerrain: volumetrics.setGroundFogTerrain,
      setLamps: volumetrics.setLamps,
      setLocalVolumes: volumetrics.setLocalVolumes,
      setup: volumetrics.setup,
      shadowCoverage: volumetrics.shadowCoverage,
      volume: volumetrics.volume
    }
  };
};

/** The match pipeline: the success value of {@link createPipeline}. */
export type Pipeline = ReturnType<typeof createPipeline>;
