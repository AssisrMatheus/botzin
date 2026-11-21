// The `resolve` stage (T-456, temporal-aa.md "As built"): anti-aliasing, temporal resolve and upscale in the pipeline's
// `resolve` slot, before bloom and the output transform, so the HUD overlay layers the `output` stage composites are never
// jittered, filtered, upscaled or sharpened (the reference frame draws its UI after the upscale and the sharpen,
// research/capture-water-post-aa.md). Two families:
//
// - temporal: three.js r187 `TRAANode` at output size or `TAAUNode` from the scaled scene pass, over the scene pass's
//   depth and MRT velocity; they own the camera jitter for the pipeline's render only (`renderPipelineState.
//   viewOffsetOwner`, `OnBeforeRenderPipeline` / `OnAfterRenderPipeline`), so the simulation and anything that reads
//   the camera outside the pipeline's render see it unjittered. RCAS (`SharpenNode`) follows at the RCAS amount.
// - spatial: MSAA in the scene pass, then FSR 1 (EASU from the scaled image, RCAS) and/or FXAA or SMAA at output size.
//
// The post filters and RCAS expect display-referred input; the stage works in linear HDR, so it wraps them in a reversible
// tone map (`c / (1 + max(c))`, then the sRGB curve) and inverts it after: no value is lost or clamped, and bloom and the
// tone curve still receive linear HDR. Classic builds no stage.
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import {
  max,
  type pass,
  rtt,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  uniform,
  vec4
} from 'three/tsl';
import {
  type Camera,
  HalfFloatType,
  type Node,
  type TextureNode
} from 'three/webgpu';

import { rcasStops, type ResolveSetup } from '../resolve-setup.ts';

/** What the stage reads: the camera it jitters and the current scene pass (a feature switch may replace it). */
export type ResolveContext = {
  readonly camera: Camera;
  readonly scenePass: () => ReturnType<typeof pass>;
};

/** The temporal nodes' build-time values (baked in r187, so a change is a rebuild; levers `resolve.*`). */
export type ResolveTunables = {
  /** TAAU's minimum share of the current frame (`currentFrameWeight`, r187 default 0.025). */
  readonly currentWeight: number;
  /** Screen speed in pixels at which history weight reaches zero (`maxVelocityLength`, r187 default 128). */
  readonly maxVelocityPixels: number;
};

/** The r187 defaults (`TRAANode.js:112`, `TAAUNode.js:122,133`). */
export const DEFAULT_TUNABLES: ResolveTunables = {
  currentWeight: 0.025,
  maxVelocityPixels: 128
};

/** The largest channel. */
const maxOf = (rgb: Node<'vec3'>) => max(rgb.x, max(rgb.y, rgb.z));

/** Linear HDR to a display-like encoding the post filters expect: a reversible tone map, then the sRGB curve. */
const encode = (color: Node) => {
  const value = color as Node<'vec4'>;
  const rgb = value.rgb.max(0);

  const mapped = rgb.div(maxOf(rgb).add(1));

  return vec4(sRGBTransferOETF(mapped) as Node<'vec3'>, value.a);
};

/** The inverse of {@link encode}: exact for every non-negative colour (`t / (1 - max(t))`). */
const decode = (color: Node) => {
  const value = color as Node<'vec4'>;
  const mapped = sRGBTransferEOTF(value.rgb) as Node<'vec3'>;

  return vec4(mapped.div(maxOf(mapped).oneMinus().max(1e-4)), value.a);
};

/** One disposable node the stage owns. */
type Owned = { readonly dispose: () => void };

/** Creates the stage for one graph (`graphKeyOf`); the RCAS amount and the render scale are live. */
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
export const createResolve = (
  context: ResolveContext,
  setup: ResolveSetup,
  tunables: ResolveTunables = DEFAULT_TUNABLES
) => {
  const stops = uniform(rcasStops(setup.sharpness));
  // Render targets at the scene's render scale (the beauty of TAAU when an earlier stage changed the colour, FSR 1's
  // input); each follows `setScale`.
  const scaled: { setResolutionScale: (scale: number) => unknown }[] = [];
  let owned: Owned[] = [];
  let scale = 1;
  let built: undefined | { readonly input: Node; readonly output: Node };
  let disposed = false;

  /**
   * A colour-only render target of `node`, owned by the stage: at the render scale (it follows `setScale`) or at output
   * size. Every texture a node in this stage reads is made here, never by a three.js node's own `convertToTexture`: an
   * r187 display node frees its own targets on `dispose` but not the `RTTNode` it made of its input
   * (`SharpenNode.js:260-268`, `FXAANode.js`, `RTTNode.js:322`), and that one, with a depth attachment by default, was
   * the 44.2 MB left behind by every TRAA round trip at 2560x1440 (T-456 attempt 2).
   */
  // spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
  const ownedTexture = (node: Node, atScale: boolean) => {
    const target = rtt(node, null, null, {
      depthBuffer: false,
      resolutionScale: atScale ? scale : 1,
      type: HalfFloatType
    });

    if (atScale) scaled.push(target);
    owned.push({
      /** Frees the node, its material and its target (`RTTNode.dispose`). */
      dispose: () => {
        target.dispose();
      }
    });

    return target as unknown as TextureNode;
  };
  /** A render target of `node` at the render scale. */
  const atRenderScale = (node: Node) => ownedTexture(node, true);

  /** Keeps a node for disposal and returns it. */
  const keep = <N extends { dispose: () => void }>(node: N) => {
    owned.push(node);

    return node;
  };

  /** The temporal family: TRAA or TAAU over the scene pass's depth and velocity, then RCAS. */
  const temporal = (previous: Node, scenePass: ReturnType<typeof pass>) => {
    const beauty =
      previous === (scenePass as unknown as Node)
        ? scenePass.getTextureNode('output')
        : atRenderScale(previous);
    const depth = scenePass.getTextureNode('depth');
    const velocity = scenePass.getTextureNode('velocity');
    const { camera } = context;
    const node =
      setup.kind === 'taau'
        ? keep(taau(beauty, depth, velocity, camera))
        : keep(traa(beauty, depth, velocity, camera));

    node.maxVelocityLength = tunables.maxVelocityPixels;
    if ('currentFrameWeight' in node)
      node.currentFrameWeight = tunables.currentWeight;
    node.name = `resolve.${setup.kind}`;

    const rcas = keep(sharpen(ownedTexture(encode(node), false), stops));

    rcas.name = 'resolve.rcas';

    return decode(rcas.getTextureNode());
  };

  /** The spatial family: FSR 1 from the scaled image, then FXAA or SMAA at output size. */
  const spatial = (previous: Node) => {
    let color: Node = encode(previous);

    if (setup.upscale === 'fsr1') {
      const upscale = keep(fsr1(atRenderScale(color), stops));

      upscale.name = 'resolve.fsr1';
      color = (
        upscale as unknown as { getTextureNode: () => TextureNode }
      ).getTextureNode();
    }

    // A post filter reads a texture: the upscale's, or one this stage owns (never one three.js makes and keeps).
    if (
      (setup.kind === 'fxaa' || setup.kind === 'smaa') &&
      setup.upscale !== 'fsr1'
    ) {
      color = ownedTexture(color, false);
    }

    if (setup.kind === 'fxaa') {
      const filter = keep(fxaa(color));

      filter.name = 'resolve.fxaa';
      color = filter;
    } else if (setup.kind === 'smaa') {
      const filter = keep(smaa(color));

      filter.name = 'resolve.smaa';
      color = filter.getTextureNode();
    }

    return decode(color);
  };

  /** Frees every node of the current build. */
  const release = () => {
    for (const node of owned) node.dispose();
    owned = [];
    scaled.length = 0;
    built = undefined;
  };

  return {
    /** What a check reads. */
    describe: () => ({
      kind: setup.kind,
      msaaSamples: setup.msaaSamples,
      nodes: owned.length,
      scale,
      sharpness: setup.sharpness,
      upscale: setup.upscale
    }),
    /** Frees the nodes and their targets. */
    dispose: () => {
      if (!disposed) release();
      disposed = true;
    },
    /** Nodes owned now (each holds its render targets). */
    ownedResources: () => (disposed ? 0 : owned.length),
    /** The render scale of the scaled targets (live). */
    setScale: (next: number) => {
      scale = next;
      for (const target of scaled) target.setResolutionScale(next);
    },
    /** The RCAS amount (live): 0 none, 1 strongest. */
    setSharpness: (amount: number) => {
      stops.value = rcasStops(amount);
    },
    stage: {
      /**
       * The stage's node over the previous stage's colour. A rebuild with the same input reuses the nodes, so the
       * temporal history survives an unrelated graph change; a new input builds them again.
       */
      build: (previous: Node) => {
        if (built?.input === previous) return built.output;

        release();

        const scenePass = context.scenePass();
        const output =
          setup.kind === 'taau' || setup.kind === 'traa'
            ? temporal(previous, scenePass)
            : spatial(previous);

        built = { input: previous, output };

        return output;
      },
      enabled: true,
      id: 'resolve',
      slot: 'resolve' as const
    }
  };
};

/** The stage: the success value of {@link createResolve}. */
export type Resolve = ReturnType<typeof createResolve>;
