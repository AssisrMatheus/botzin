import { bloomFeature } from './bloom.ts';
import { fogFeature } from './fog.ts';
import { lightingFeature } from './lighting.ts';
import { outputFeature } from './output.ts';
import { scenePassFeature } from './scene-pass.ts';

/** The renderer features currently wired by the Classic preset. */
export const FEATURES = {
  bloom: bloomFeature,
  fog: fogFeature,
  lighting: lightingFeature,
  output: outputFeature,
  scene: scenePassFeature
};
