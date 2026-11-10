import type { WebGPURenderer } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import {
  createSceneLighting,
  type LightingDesc,
  MATCH_LIGHTING
} from '../scene-lighting.ts';

/** Classic's mission lighting and baked terrain lightmap seam. */
export const lightingFeature = {
  apply: 'rebuild',
  /** Creates the scene lighting from the map's `Sun` (world_1's by default). */
  create: (
    renderer: WebGPURenderer,
    _params?: { readonly model: 'baked'; readonly shadows: 'off' },
    sun: LightingDesc = MATCH_LIGHTING
  ) => {
    const lighting = createSceneLighting(renderer, sun);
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
