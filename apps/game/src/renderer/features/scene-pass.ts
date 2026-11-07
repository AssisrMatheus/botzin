import { pass } from 'three/tsl';
import { type Camera, NodeUpdateType, type Scene } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

/** The scene feature owns its render target and the required scene stage. */
export const scenePassFeature = {
  apply: 'rebuild',
  /** Creates the unchanged half-float scene pass. */
  create: (
    { camera, scene }: { readonly camera: Camera; readonly scene: Scene },
    params: { readonly msaaSamples: number }
  ) => {
    // Classic uses the same four samples as the renderer used before the preset.
    const scenePass = pass(scene, camera, { samples: params.msaaSamples });
    scenePass.updateBeforeType = NodeUpdateType.RENDER;
    let disposed = false;
    const feature = {
      /** Reports the samples owned by this pass. */
      describe: () => ({ samples: params.msaaSamples }),
      /** Releases the target owned by this feature. */
      dispose: () => {
        if (!disposed) scenePass.dispose();
        disposed = true;
      },
      /** The pass owns one render target until it is disposed. */
      ownedResources: () => (disposed ? 0 : 1),
      scenePass,
      stage: {
        /** The scene stage starts the chain with its owned pass. */
        build: () => scenePass,
        enabled: true,
        id: 'scene',
        required: true,
        slot: 'scene' as const
      },
      /** A sample change requires replacing this pass at a frame boundary. */
      update: (next: { readonly msaaSamples: number }) =>
        next.msaaSamples === params.msaaSamples
          ? undefined
          : new Error('scene pass requires rebuild')
    };
    return feature satisfies FeatureInstance<{ readonly msaaSamples: number }>;
  },
  id: 'scene',
  seam: 'scene-pass'
} satisfies GraphicsFeature<
  { readonly camera: Camera; readonly scene: Scene },
  { readonly msaaSamples: number },
  FeatureInstance<{ readonly msaaSamples: number }>
>;
