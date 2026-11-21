// The Modern frame's backbone as data (T-453): which shared pieces a resolved settings mix needs. The scene pass's MRT
// `velocity`, the depth and normal pre-pass at its scale, the min/max depth pyramid over it, and the lighting model of
// every material are not settings; the resolver derives them from the settings that consume them
// (`packages/graphics-presets/src/rules.ts` `derive`, quality-tiers.md "Shared inputs, derived, not a setting"). The
// pipeline builds exactly what this says and nothing else, so all-classic builds nothing. Also the typed registry the
// pipeline hands those pieces to features through ("frame inputs"), so a later phase reads a texture node by name and
// never rebuilds the wiring. Pure data: it imports no three.js, so Bun tests run it without a GPU.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built

/** The shared pieces of one frame. */
export type FrameSetup = {
  /** The depth pyramid over the pre-pass depth (only with a pre-pass). */
  readonly depthPyramid: boolean;
  readonly lightingModel: LightingModelId;
  /** The pre-pass's resolution scale, or `null` when nothing reads it. */
  readonly prePassScale: null | number;
  /** MRT `velocity` on the scene pass. */
  readonly velocity: boolean;
};

/** The lighting model of every material (lighting-shadows.md, "Reasoning"): the original's baked light, or the sun. */
export type LightingModelId = 'baked' | 'realtime';

/** The Classic frame: nothing shared is built and the materials keep the original's light. */
export const CLASSIC_FRAME: FrameSetup = {
  depthPyramid: false,
  lightingModel: 'baked',
  prePassScale: null,
  velocity: false
};

/** Reads the frame setup from a resolver's parameters (`ResolvedSettings.params`). */
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
export const frameSetupOf = (
  params: Readonly<Record<string, unknown>>
): FrameSetup => {
  const scale = params['prePass.scale'];
  const prePassScale = typeof scale === 'number' && scale > 0 ? scale : null;

  return {
    // The pyramid is built from the pre-pass depth; the resolver never asks for one without the other.
    depthPyramid: prePassScale !== null && params.depthPyramid === true,
    lightingModel:
      params['lighting.model'] === 'realtime' ? 'realtime' : 'baked',
    prePassScale,
    velocity: params['scenePass.velocity'] === true
  };
};

/** Whether two setups build the same frame. */
export const sameFrame = (left: FrameSetup, right: FrameSetup) =>
  left.depthPyramid === right.depthPyramid &&
  left.lightingModel === right.lightingModel &&
  left.prePassScale === right.prePassScale &&
  left.velocity === right.velocity;

/**
 * The names a feature reads the frame's shared buffers by: the pre-pass depth and view normal, the depth pyramid
 * (RG: min, max; one mip per level), the scene pass's velocity and emissive attachments. Each exists only while a
 * resolved setting consumes it.
 */
export const FRAME_INPUTS = [
  'prePassDepth',
  'prePassNormal',
  'depthPyramid',
  'velocity',
  'emissive',
  // The sky and clouds as a cube, one face refreshed a frame (T-460, clouds.md section 9): reflections and ambient read it.
  'skyCube',
  // The sky's nine SH coefficients over that cube, a storage buffer of `vec4` (T-460; time-of-day-weather.md 1.4).
  'skySH',
  // The local light buffer (T-463, lighting-shadows.md "Local lights as built"): diffuse irradiance of the frame's local
  // lights at the pre-pass surfaces, RGB half float. Probe GI and the fog volume (T-450 phases) may read it.
  'localLights',
  // The additive particle pass's MRT `emissive` attachment while bloom is on (T-463, emissives.md "Emissive pass as
  // built"): bloom's second input beside `emissive`.
  'particleEmissive'
] as const;

/** One frame input's name. */
export type FrameInputName = (typeof FRAME_INPUTS)[number];

/**
 * Creates the frame inputs registry over a node type (three.js `Node` in the app, anything in a test). The pipeline
 * writes it when it builds or drops a piece; a feature reads it in its `create` and fails with a clear error when its
 * input is not built.
 */
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
export const createFrameInputs = <N>() => {
  const inputs = new Map<FrameInputName, N>();

  return {
    /** Forgets an input (its piece was dropped). */
    delete: (name: FrameInputName) => {
      inputs.delete(name);
    },
    /** The input, or `undefined` when no setting built it. */
    get: (name: FrameInputName) => inputs.get(name),
    /** The built inputs, in the declared order, as plain data. */
    list: () => FRAME_INPUTS.filter((name) => inputs.has(name)),
    /** The input, or an error naming what builds it. */
    require: (name: FrameInputName) =>
      inputs.get(name) ??
      new Error(
        `frame input "${name}" is not built: a resolved setting must consume it (frame.md, "The frame backbone")`
      ),
    /** Records an input. */
    set: (name: FrameInputName, node: N) => {
      inputs.set(name, node);
    }
  };
};

/** The registry: the success value of {@link createFrameInputs}. */
export type FrameInputs<N> = ReturnType<typeof createFrameInputs<N>>;
