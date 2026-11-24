// The Modern lens stages (T-457): depth of field and motion blur in the `resolve` slot after the resolve (linear HDR, at
// output size, before bloom), and the `lens` stage (barrel distortion and chromatic aberration) last in the `display`
// slot, on display-referred values. Each is built only while a resolved setting asks for it (`lens-setup.ts`) and owns
// its render targets, released when a level change replaces it; all-classic builds none. The look values are the `lens`
// levers (`lens-params.ts`), read live by uniforms.
// spec: docs/modern-rendering/lens-effects.md
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import {
  convertToTexture,
  dot,
  float,
  Fn,
  int,
  length,
  Loop,
  max,
  min,
  mix,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec4
} from 'three/tsl';
import { type Camera, type Node, type RenderTarget } from 'three/webgpu';

import type { DofKind } from '../lens-setup.ts';

import { lensParams } from './lens-params.ts';

/** What the lens stages read from the pipeline. */
export type LensContext = {
  readonly camera: Camera & { readonly far: number };
  /** The scene pass's view Z (r187 `PassNode.getViewZNode`). */
  readonly viewZ: () => Node;
};

/** A built lens stage: its stage fields, what it owns and how to free it. */
export type LensStage = {
  readonly build: (previous: Node) => Node;
  readonly describe: () => Readonly<Record<string, unknown>>;
  readonly dispose: () => void;
  readonly id: string;
  readonly order: number;
  /** The render targets the stage owns while built (the frame.md memory oracle counts them). */
  readonly ownedResources: () => number;
  readonly slot: 'display' | 'resolve';
};

/** In-slot order (`pipeline-stages.ts`): after the resolve (0), depth of field then motion blur; the lens last. */
export const LENS_ORDER = { dof: 1, lens: 10, motionBlur: 2 } as const;

/** The render targets each depth-of-field node owns (r187 node sources), besides any input copy. */
/**
 * The view depths, as shares of the camera's far plane, over which a pixel turns from scene to sky for the bokeh depth of
 * field (the cleared depth reads the far plane; T-450 fix wave).
 */
export const SKY_DEPTH_SHARE = [0.98, 0.995] as const;

export const DOF_TARGETS = {
  // `DepthOfFieldNode` `_CoCRT`, `_CoCBlurredRT`, `_blur64RT`, `_blur16NearRT`, `_blur16FarRT`, `_compositeRT`, plus the
  // sky's `GaussianBlurNode` `_horizontalRT`, `_verticalRT` (T-450 fix wave).
  bokeh: 8,
  // `GaussianBlurNode` `_horizontalRT`, `_verticalRT`.
  gaussian: 2
} as const;

/** A disposable part a stage holds and the render targets it owns; `RTTNode` and the effect nodes have `dispose`. */
type Owned = {
  readonly part: { dispose: () => void };
  readonly targets: number;
};

/** The render targets a stage's parts own. */
const targetsOf = (owned: readonly Owned[]) =>
  owned.reduce((sum, entry) => sum + entry.targets, 0);

/** Frees every part and forgets it. */
const free = (owned: Owned[]) => {
  for (const entry of owned.splice(0)) entry.part.dispose();
};

/**
 * Builds a stage's nodes once per input: the pipeline composes every stage again whenever any stage changes, so a
 * stage keeps its nodes while its input is the same node, and frees them (the graph that held them is replaced before
 * the next draw) when a stage before it changed its input.
 */
const perInput = (owned: Owned[], make: (previous: Node) => Node) => {
  let input: Node | undefined;
  let result: Node | undefined;

  return (previous: Node) => {
    if (previous !== input || result === undefined) {
      free(owned);
      input = previous;
      result = make(previous);
    }

    return result;
  };
};

/**
 * The texture a resampling stage reads: `previous` itself, a pass's own texture, or an `RTTNode` copy that the stage
 * then owns (r187 `RTTNode.js:365-372`).
 */
const textureOf = (previous: Node, owned: Owned[]) => {
  const texture = convertToTexture(previous);

  if ((texture as { readonly isRTTNode?: boolean }).isRTTNode === true) {
    owned.push({ part: texture, targets: 1 });
  }

  return texture;
};

/**
 * The focus band (lens-effects.md, "The focus rule") as one signed distance: below 0 before the near limit, above 0
 * past the far limit, 0 on the playfield between; |s| = 1 is full blur.
 */
const bandOf = (viewZ: Node, far: Node) => {
  const depth = (viewZ as Node<'float'>).negate();
  const nearLimit = uniform(lensParams.dofNearLimit).onFrameUpdate(
    () => lensParams.dofNearLimit
  );
  const nearRamp = uniform(lensParams.dofNearRamp).onFrameUpdate(
    () => lensParams.dofNearRamp
  );
  const farShare = uniform(lensParams.dofFarShare).onFrameUpdate(
    () => lensParams.dofFarShare
  );
  const farRamp = uniform(lensParams.dofFarRamp).onFrameUpdate(
    () => lensParams.dofFarRamp
  );
  const farLimit = (far as Node<'float'>).mul(farShare);
  const before = depth.sub(nearLimit).div(nearRamp).min(0);
  const after = depth
    .sub(farLimit)
    .div((far as Node<'float'>).mul(farRamp))
    .max(0);

  return before.add(after);
};

/** The internals of r187 `DepthOfFieldNode` the full-size level resizes (`DepthOfFieldNode.js:88-135`, `:262-270`). */
type DofInternals = {
  _blur16FarRT: RenderTarget;
  _blur16NearRT: RenderTarget;
  _blur64RT: RenderTarget;
  _CoCBlurNode: { resolutionScale: number };
  _CoCBlurredRT: RenderTarget;
  setSize: (width: number, height: number) => void;
};

/**
 * Depth of field: `gaussian` mixes r187's half-size Gaussian blur in by the band's blur factor; `bokeh` hands the band
 * to r187's `dof()` as its view Z (focus 0, focal length 1), with its blurs at `scale / 2` of the output: the node's own
 * half size at `scale` 1 (ultra), a quarter at 0.5 (high). Full-size blurs cost 2.3 to 3.1 ms at 2560x1440 (T-457
 * attempt 1) and were dropped.
 */
// spec: docs/modern-rendering/lens-effects.md#depth-of-field-depth-effects
export const createDofStage = (
  context: LensContext,
  setup: { readonly kind: DofKind; readonly scale: number }
): LensStage => {
  const owned: Owned[] = [];
  const far = uniform(context.camera.far).onFrameUpdate(
    () => context.camera.far
  );

  return {
    /** The depth of field over the resolved colour. */
    build: perInput(owned, (previous: Node) => {
      const input = textureOf(previous, owned);
      const band = bandOf(context.viewZ(), far);

      if (setup.kind === 'gaussian') {
        const radius = uniform(lensParams.dofRadius).onFrameUpdate(
          () => lensParams.dofRadius
        );
        const blurred = gaussianBlur(input, radius, 4, {
          resolutionScale: setup.scale
        });

        blurred.name = 'dof';
        owned.push({ part: blurred, targets: DOF_TARGETS.gaussian });

        return mix(input, blurred, smoothstep(0, 1, band.abs()));
      }

      const bokehScale = uniform(lensParams.dofBokehScale).onFrameUpdate(
        () => lensParams.dofBokehScale
      );
      // The sky and its clouds are at infinity (the cleared depth, view Z = -far): r187's bokeh gathers their bright
      // patches into its kernel's shape at full CoC (pill-shaped clouds on world_4 at `ultra`, T-450 final validator).
      // They leave the bokeh (CoC 0 there) and take the half-size Gaussian instead, which keeps them soft and shapeless.
      const sky = smoothstep(
        far.mul(SKY_DEPTH_SHARE[0]),
        far.mul(SKY_DEPTH_SHARE[1]),
        (context.viewZ() as Node<'float'>).negate()
      );
      const node = dof(
        input,
        band.mul(float(1).sub(sky)).negate(),
        0,
        1,
        bokehScale
      );

      node.name = 'dof';
      owned.push({
        part: node,
        targets: DOF_TARGETS.bokeh - DOF_TARGETS.gaussian
      });

      const skyRadius = uniform(lensParams.dofRadius).onFrameUpdate(
        () => lensParams.dofRadius
      );
      // A quarter of the output size: the sky is smooth (about 0.3 GPU ms at 2560x1440 at half or a quarter, its
      // horizontal pass reads the full-size input; T-450 fix wave, `work/t-450/fix-a/w3-w4-dof2`).
      const skyBlur = gaussianBlur(input, skyRadius, 4, {
        resolutionScale: setup.scale / 4
      });

      skyBlur.name = 'dof: sky';
      owned.push({ part: skyBlur, targets: DOF_TARGETS.gaussian });

      // The near field's CoC blur (`DepthOfFieldNode.js:199`, a Gaussian at the CoC's full size) only feeds the blur-size
      // `_CoCBlurredRT`, so it runs at that size too: 0.6 ms at 2560x1440 at full size (T-457 attempt 2).
      (node as unknown as DofInternals)._CoCBlurNode.resolutionScale =
        setup.scale / 2;

      if (setup.scale < 1) {
        // r187's node sizes its blur targets at half its input (`setSize`, `DepthOfFieldNode.js:262-270`); below scale
        // 1 they go to `scale / 2` of it after each call, keeping the CoC and the composite at full size. Its kernel is
        // in full-size texels (`_invSize`), so the bokeh keeps its size and loses resolution, not reach (T-457 attempt 2).
        const internals = node as unknown as DofInternals;
        const ownSize = internals.setSize.bind(node);
        const share = setup.scale / 2;

        /** The node's own sizing, then its four blur targets at `scale / 2`. */
        internals.setSize = (width: number, height: number) => {
          ownSize(width, height);
          const blurWidth = Math.max(1, Math.round(width * share));
          const blurHeight = Math.max(1, Math.round(height * share));

          internals._CoCBlurredRT.setSize(blurWidth, blurHeight);
          internals._blur64RT.setSize(blurWidth, blurHeight);
          internals._blur16NearRT.setSize(blurWidth, blurHeight);
          internals._blur16FarRT.setSize(blurWidth, blurHeight);
        };
      }

      return mix(
        node as unknown as Node<'vec4'>,
        skyBlur,
        sky.mul(smoothstep(0, 1, band.abs()))
      );
    }),
    /** The technique and its scale. */
    describe: () => ({ kind: setup.kind, scale: setup.scale }),
    /** Frees the input copy and the blur's targets. */
    dispose: () => {
      free(owned);
    },
    id: 'dof',
    order: LENS_ORDER.dof,
    /** The render targets the built nodes own. */
    ownedResources: () => targetsOf(owned),
    slot: 'resolve'
  };
};

/**
 * Motion blur from the scene pass's MRT `velocity` (NDC motion since the last frame, r187 `VelocityNode.js:171-183`):
 * the UV motion (half, y flipped) times the amount (1 = the whole frame interval), clamped to `motionMaxLength` of the
 * screen, averaged over `motionSamples` taps centred on the pixel.
 */
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
export const createMotionBlurStage = (
  velocity: Node,
  amount: { value: number }
): LensStage => {
  const owned: Owned[] = [];

  return {
    /** The blur over the colour so far. */
    build: perInput(owned, (previous: Node) => {
      const input = textureOf(previous, owned) as Node<'vec4'> & {
        sample: (at: Node) => Node<'vec4'>;
      };
      const shutter = uniform(amount.value).onFrameUpdate(() => amount.value);
      const maxLength = uniform(lensParams.motionMaxLength).onFrameUpdate(
        () => lensParams.motionMaxLength
      );
      const samples = uniform(lensParams.motionSamples, 'int').onFrameUpdate(
        () => Math.max(2, Math.round(lensParams.motionSamples))
      );
      const blurred = Fn(() => {
        const at = uv();
        const motion = (velocity as Node<'vec4'>).xy
          .mul(vec2(0.5, -0.5))
          .mul(shutter);
        const span = length(motion);
        const step = motion.mul(min(1, maxLength.div(max(span, 1e-6))));
        const sum = vec4(0).toVar();
        const count = float(samples);

        Loop(
          { condition: '<', end: samples, start: int(0), type: 'int' },
          ({ i }: { i: Node<'int'> }) => {
            const t = float(i).add(0.5).div(count).sub(0.5);

            sum.addAssign(input.sample(at.add(step.mul(t))));
          }
        );

        return sum.div(count);
      })();

      return blurred;
    }),
    /** The amount now. */
    describe: () => ({ amount: amount.value }),
    /** Frees the input copy (none when the input was already a texture). */
    dispose: () => {
      free(owned);
    },
    id: 'motion-blur',
    order: LENS_ORDER.motionBlur,
    /** The render targets the built nodes own. */
    ownedResources: () => targetsOf(owned),
    slot: 'resolve'
  };
};

/**
 * The `lens` stage: barrel distortion `p (1 + k r^2) / (1 + k)` in an aspect-corrected space whose corners are at
 * r = 1 (so the corners stay on the corners), then the green and blue channels pulled toward the centre by `a r^2` and
 * `2 a r^2` (red unmoved), so the centre is clean and nothing samples outside the frame. One pass over the encoded image.
 */
// spec: docs/modern-rendering/lens-effects.md#chromatic-aberration-and-lens-distortion
export const createLensStage = (
  setup: { readonly aberration: boolean; readonly distortion: boolean },
  aspect: { readonly value: number }
): LensStage => {
  const owned: Owned[] = [];

  return {
    /** Distorts and splits the displayed image. */
    build: perInput(owned, (previous: Node) => {
      const input = textureOf(previous, owned) as Node<'vec4'> & {
        sample: (at: Node) => Node<'vec4'>;
      };
      const k = uniform(0).onFrameUpdate(() =>
        setup.distortion ? lensParams.distortion : 0
      );
      const a = uniform(0).onFrameUpdate(() =>
        setup.aberration ? lensParams.aberration : 0
      );
      const ratio = uniform(aspect.value).onFrameUpdate(() => aspect.value);
      const lensed = Fn(() => {
        const p = uv().sub(0.5).mul(2);
        // The aspect-corrected radius, 1 at a corner.
        const q = p.mul(vec2(ratio, 1)).div(ratio.mul(ratio).add(1).sqrt());
        const r2 = dot(q, q);
        const bent = p.mul(r2.mul(k).add(1)).div(k.add(1));
        const red = input.sample(bent.mul(0.5).add(0.5)).r;
        const green = input.sample(
          bent
            .mul(float(1).sub(a.mul(r2)))
            .mul(0.5)
            .add(0.5)
        ).g;
        const blue = input.sample(
          bent
            .mul(float(1).sub(a.mul(2).mul(r2)))
            .mul(0.5)
            .add(0.5)
        );

        return vec4(red, green, blue.b, blue.a);
      })();

      return lensed;
    }),
    /** Which parts are on. */
    describe: () => ({
      aberration: setup.aberration,
      distortion: setup.distortion
    }),
    /** Frees the input copy. */
    dispose: () => {
      free(owned);
    },
    id: 'lens',
    order: LENS_ORDER.lens,
    /** The render targets the built nodes own. */
    ownedResources: () => targetsOf(owned),
    slot: 'display'
  };
};
