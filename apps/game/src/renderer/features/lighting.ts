import type { WebGPURenderer } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { createSceneLighting, MATCH_LIGHTING } from '../scene-lighting.ts';

/** Classic's mission lighting and baked terrain lightmap seam. */
export const lightingFeature = {
  apply: 'rebuild',
  /** Creates the existing scene lighting. */
  create: (renderer: WebGPURenderer) => {
    const lighting = createSceneLighting(renderer, MATCH_LIGHTING);
    const feature = {
      ...lighting,
      /** Classic only supports baked lighting and disabled shadows. */
      update: (): Error | undefined => undefined
    };
    return feature satisfies FeatureInstance<{
      readonly model: 'baked';
      readonly shadows: 'off';
    }>;
  },
  id: 'lighting',
  seam: 'lighting'
} satisfies GraphicsFeature<
  WebGPURenderer,
  { readonly model: 'baked'; readonly shadows: 'off' },
  FeatureInstance<{ readonly model: 'baked'; readonly shadows: 'off' }>
>;
