import type { Scene } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { createWorldFogModel, type FogSky, installFog } from '../world-fog.ts';

/** Classic's shared original fog model. */
export const fogFeature = {
  apply: 'live',
  /**
   * Creates the original fog model from the map's sky (world_1's by default) and owns its scene attachment. The sky's
   * `fogStart` is the dev override the scene parsed (`parseDevFogStart`), never read from the URL here.
   */
  create: (sky?: FogSky) => {
    const model = createWorldFogModel(sky);
    let scene: Scene | undefined;
    let node: Scene['fogNode'] = null;
    /** Releases this feature's node without replacing another feature's fog. */
    const dispose = () => {
      node?.dispose();
      if (scene !== undefined && scene.fogNode === node) scene.fogNode = null;
      scene = undefined;
      node = null;
    };
    const feature = {
      /** Reports the selected fog model. */
      describe: () => ({ model: 'original' as const }),
      dispose,
      /** Installs this model into its scene after the match has created it. */
      install: (target: Scene) => {
        dispose();
        scene = target;
        installFog(target, model);
        node = target.fogNode;
      },
      model,
      /** Reports the attached node owned by this feature. */
      ownedResources: () => (node === null ? 0 : 1),
      /** The only currently supported fog model is original. */
      update: (): Error | undefined => undefined
    };
    return feature satisfies FeatureInstance<{ readonly model: 'original' }>;
  },
  id: 'fog',
  seam: 'fog'
} satisfies GraphicsFeature<
  FogSky | undefined,
  { readonly model: 'original' },
  FeatureInstance<{ readonly model: 'original' }>
>;
