import BloomNode from 'three/addons/tsl/display/BloomNode.js';
import {
  context,
  float,
  isolate,
  luminance,
  max,
  uniform,
  uv,
  vec2,
  vec4
} from 'three/tsl';
import { type Node, type NodeFrame, Vector2 } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { bloomParams } from './bloom-params.ts';

/**
 * What the feature reads: the emissive light to blur, the scene pass's MRT `emissive` attachment plus the additive
 * particle pass's (T-463, emissives.md "Emissive pass as built").
 */
export type BloomContext = {
  readonly emissive: Node<'vec4'>;
};

/** The values a preset gives bloom. */
export type BloomParams = {
  readonly radius: number;
  readonly strength: number;
  readonly threshold: number;
};

/**
 * `BloomNode` owns one bright-pass target and one horizontal and one vertical target per blur mip
 * (r187 `BloomNode.js` `_nMips = 5`).
 */
export const BLOOM_TARGETS = 1 + 2 * 5;

/** The blur mips `BloomNode` composites (r187 `_nMips`). */
const MIPS = 5;

/**
 * r187 `BloomNode`'s fixed composite factors at its `radius` 0 (`bloomFactors` `[1, 0.8, 0.6, 0.4, 0.2]`,
 * `lerpBloomFactor(f, 0) = f`); the per-mip tint divides them out so the weights below are the only ones applied.
 */
const NODE_FACTORS = [1, 0.8, 0.6, 0.4, 0.2] as const;

/**
 * The soft knee's half width as a share of the threshold (T-517): the bright pass starts at `threshold * (1 - 0.5)` and
 * is linear above `threshold * (1 + 0.5)`. Modern look value, not in the original; fixed with the threshold so the
 * knee follows it when the threshold lever moves.
 */
export const BLOOM_KNEE_SHARE = 0.5;

/**
 * The energy-normalised weights of the five blur mips (T-517): mip `i` gets `radius^i`, then all are divided by their
 * sum, so the pyramid adds exactly the bright pass's energy (r187 sums its five mips unnormalised, three times the
 * energy at its radius 0.5) and a small radius keeps the glow in the finest mips. `radius` 0 is the finest mip alone,
 * 1 all five equally. Writes into `out` (no allocation per frame).
 */
// spec: docs/modern-rendering/lens-effects.md#bloom-intensity
export const bloomMipWeights = (radius: number, out: number[]) => {
  const falloff = Math.min(Math.max(radius, 0), 1);
  let sum = 0;

  for (let index = 0; index < MIPS; index += 1) {
    const weight = falloff ** index;
    out[index] = weight;
    sum += weight;
  }
  for (let index = 0; index < MIPS; index += 1) {
    out[index] = (out[index] ?? 0) / sum;
  }

  return out;
};

/**
 * The soft-knee curve of the bright pass (T-517; the quadratic knee of Jimenez 2014, "Next generation post processing in
 * Call of Duty: Advanced Warfare"): the share of a value of brightness `bright` that reaches the blur. 0 below
 * `threshold - knee`, a quadratic ramp across the knee, then `(bright - threshold) / bright`. Mirrors the shader.
 */
// spec: docs/modern-rendering/lens-effects.md#bloom-intensity
export const bloomKneeShare = (bright: number, threshold: number) => {
  const knee = Math.max(threshold * BLOOM_KNEE_SHARE, 1e-4);
  const ramp = Math.min(Math.max(bright - threshold + knee, 0), 2 * knee);
  const soft = (ramp * ramp) / (4 * knee);

  return Math.max(soft, bright - threshold) / Math.max(bright, 1e-4);
};

/**
 * The bright pass (T-517), injected through r187 `BloomNode.highPassFn`. It runs once per half-resolution texel, so it
 * reads the four full-resolution texels under it and averages them with Karis weights `1 / (1 + luminance)` (Karis 2013,
 * "Real Shading in Unreal Engine 4"): a lone sub-pixel spark cannot flicker into a bright blob. Then the soft knee
 * ({@link bloomKneeShare}) keeps everything below about display white out of the blur.
 */
const brightPass = (
  input: Node<'vec4'>,
  threshold: Node<'float'>,
  texel: Node<'vec2'>
): Node<'vec4'> => {
  const base = uv();
  /** One tap of the input moved by `(x, y)` texels: its colour times its Karis weight, and that weight. */
  const tap = (x: number, y: number) => {
    const offset = texel.mul(vec2(x, y));
    // BumpMapNode's pattern (r187 `src/nodes/display/BumpMapNode.js`): an isolated copy of the input with its texture
    // reads moved, so the same graph is sampled four times.
    const moved = context(isolate(input), {
      forceUVContext: true,
      /** Moves every texture read of the input by this tap's offset. */
      getUV: () => base.add(offset)
    }) as unknown as Node<'vec4'>;
    const colour = moved.rgb.max(0);
    const weight = float(1).div(float(1).add(luminance(colour)));

    return { colour: colour.mul(weight), weight };
  };
  const a = tap(-0.5, -0.5);
  const b = tap(0.5, -0.5);
  const c = tap(-0.5, 0.5);
  const d = tap(0.5, 0.5);
  const average = a.colour
    .add(b.colour)
    .add(c.colour)
    .add(d.colour)
    .div(a.weight.add(b.weight).add(c.weight).add(d.weight));
  const bright = luminance(average);
  const knee = threshold.mul(BLOOM_KNEE_SHARE).max(1e-4);
  const ramp = bright.sub(threshold).add(knee).clamp(0, knee.mul(2));
  const soft = ramp.mul(ramp).div(knee.mul(4));
  const share = max(soft, bright.sub(threshold)).div(bright.max(1e-4));

  return vec4(average.mul(share), 1);
};

/** Selective bloom: the `bloom` slot stage over the scene pass's MRT `emissive` attachment (ADR 0018 Decision 2.2). */
// spec: docs/modern-rendering/lens-effects.md#bloom-intensity
export const bloomFeature = {
  apply: 'rebuild',
  /** Creates the bloom node over the emissive input; the caller built the passes it reads with MRT `emissive`. */
  create: (context: BloomContext, params: BloomParams) => {
    Object.assign(bloomParams, params);
    const weights = [0, 0, 0, 0, 0];
    let weightedRadius = Number.NaN;
    const node = new BloomNode(context.emissive, 1, 0, 0);
    /** Writes the normalised mip weights into the node's per-mip tints when the radius lever moved. */
    const syncWeights = () => {
      if (bloomParams.radius === weightedRadius) return;
      weightedRadius = bloomParams.radius;
      bloomMipWeights(weightedRadius, weights);
      for (let index = 0; index < MIPS; index += 1) {
        const share = (weights[index] ?? 0) / (NODE_FACTORS[index] ?? 1);
        node.bloomTintColors[index]?.set(share, share, share);
      }
    };
    syncWeights();
    // The node's own radius stays 0 so its factors are NODE_FACTORS, which the tints divide out.
    node.strength.onFrameUpdate(() => {
      syncWeights();
      return bloomParams.strength;
    });
    const threshold = uniform(params.threshold).onFrameUpdate(
      () => bloomParams.threshold
    );
    const drawing = new Vector2();
    const texel = uniform(new Vector2(1, 1)).onFrameUpdate(
      (frame: NodeFrame) => {
        frame.renderer?.getDrawingBufferSize(drawing);
        return drawing.set(
          1 / Math.max(drawing.x, 1),
          1 / Math.max(drawing.y, 1)
        );
      }
    );
    /** The Karis-weighted, soft-thresholded bright pass in place of r187's hard luminance mask. */
    node.highPassFn = ({ input }) => brightPass(input, threshold, texel);
    // The Inspector's Performance tab lists a pass by its name.
    node.name = 'bloom';
    let disposed = false;
    const feature = {
      /** Reports the live values, the mip weights and the attachment the bloom reads. */
      describe: () => ({
        input: 'emissive',
        knee: bloomParams.threshold * BLOOM_KNEE_SHARE,
        mipWeights: [...weights],
        radius: bloomParams.radius,
        strength: bloomParams.strength,
        threshold: bloomParams.threshold
      }),
      /** Frees the bloom targets and materials; the scene pass owns the emissive texture. */
      dispose: () => {
        if (!disposed) node.dispose();
        disposed = true;
      },
      /** The bloom targets live until disposal. */
      ownedResources: () => (disposed ? 0 : BLOOM_TARGETS),
      stage: {
        /** Adds the blurred emissive light to the scene colour, linear HDR; the scene's alpha is kept. */
        build: (previous: Node) => {
          const scene = previous as Node<'vec4'>;
          const glow = node as unknown as Node<'vec4'>;

          return vec4(scene.rgb.add(glow.rgb), scene.a) as Node;
        },
        enabled: true,
        id: 'bloom',
        slot: 'bloom' as const
      },
      /** Writes the live values (a `live` change: the next frame reads them). */
      update: (next: BloomParams): Error | undefined => {
        Object.assign(bloomParams, next);
        return undefined;
      }
    };
    return feature satisfies FeatureInstance<BloomParams>;
  },
  id: 'bloom',
  seam: 'stage'
} satisfies GraphicsFeature<
  BloomContext,
  BloomParams,
  FeatureInstance<BloomParams>
>;
