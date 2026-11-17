import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { uniform } from 'three/tsl';
import { type Node } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { bloomParams } from './bloom-params.ts';

/** What the feature reads: the scene pass it extracts the `emissive` attachment from. */
export type BloomContext = {
  readonly scenePass: {
    readonly getTextureNode: (name: string) => Node<'vec4'>;
  };
};

/** The values a preset gives bloom. */
export type BloomParams = {
  readonly radius: number;
  readonly strength: number;
  readonly threshold: number;
};

/**
 * `BloomNode` owns one bright-pass target and one horizontal and one vertical target per blur mip
 * (r186 `BloomNode.js` `_nMips = 5`).
 */
export const BLOOM_TARGETS = 1 + 2 * 5;

/** Selective bloom: the `bloom` slot stage over the scene pass's MRT `emissive` attachment (ADR 0018 Decision 2.2). */
export const bloomFeature = {
  apply: 'rebuild',
  /** Creates the bloom node over the pass's `emissive` texture; the caller built that pass with MRT `emissive`. */
  create: (context: BloomContext, params: BloomParams) => {
    Object.assign(bloomParams, params);
    const strength = uniform(params.strength).onFrameUpdate(
      () => bloomParams.strength
    );
    const radius = uniform(params.radius).onFrameUpdate(
      () => bloomParams.radius
    );
    const threshold = uniform(params.threshold).onFrameUpdate(
      () => bloomParams.threshold
    );
    const node = bloom(
      context.scenePass.getTextureNode('emissive'),
      strength,
      radius,
      threshold
    );
    // The Inspector's Performance tab lists a pass by its name.
    node.name = 'bloom';
    let disposed = false;
    const feature = {
      /** Reports the live values and the attachment the bloom reads. */
      describe: () => ({
        input: 'emissive',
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
        /** Adds the blurred emissive light to the scene colour, linear HDR. */
        build: (previous: Node) => (previous as Node<'vec4'>).add(node) as Node,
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
