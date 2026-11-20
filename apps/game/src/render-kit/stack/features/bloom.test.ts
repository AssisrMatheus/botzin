import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera, Scene } from 'three/webgpu';

import { createStageList } from '../pipeline-stages.ts';
import { bloomLevers, bloomParams } from './bloom-params.ts';
import { BLOOM_TARGETS, bloomFeature } from './bloom.ts';
import { scenePassFeature } from './scene-pass.ts';

const values = { radius: 0.5, strength: 1, threshold: 0 };

describe('bloom feature lifecycle (ADR 0018 Decision 7 e, item 1, without a GPU)', () => {
  test('three on and off cycles own the targets while live and nothing after disposal', () => {
    for (let index = 0; index < 3; index += 1) {
      const pass = scenePassFeature.create(
        { camera: new PerspectiveCamera(), scene: new Scene() },
        { emissive: true, msaaSamples: 4 }
      );
      const feature = bloomFeature.create(
        { emissive: pass.scenePass.getTextureNode('emissive') },
        values
      );
      expect(pass.describe()).toEqual({
        mrt: ['output', 'emissive'],
        samples: 4
      });
      expect(feature.ownedResources()).toBe(BLOOM_TARGETS);
      expect(feature.describe()).toMatchObject({ input: 'emissive' });
      feature.dispose();
      feature.dispose();
      pass.dispose();
      expect(feature.ownedResources()).toBe(0);
      expect(pass.ownedResources()).toBe(0);
    }
  });
  test('update writes the live values and reports no error', () => {
    const pass = scenePassFeature.create(
      { camera: new PerspectiveCamera(), scene: new Scene() },
      { emissive: true, msaaSamples: 4 }
    );
    const feature = bloomFeature.create(
        { emissive: pass.scenePass.getTextureNode('emissive') },
        values
      );
    expect(feature.update({ radius: 0.2, strength: 2, threshold: 0.1 })).toBe(
      undefined
    );
    expect(bloomParams.strength).toBe(2);
    feature.dispose();
    pass.dispose();
    Object.assign(bloomParams, bloomLevers.defaults);
  });
  test('the stage sits in the bloom slot and can be removed again', () => {
    const pass = scenePassFeature.create(
      { camera: new PerspectiveCamera(), scene: new Scene() },
      { emissive: true, msaaSamples: 4 }
    );
    const feature = bloomFeature.create(
        { emissive: pass.scenePass.getTextureNode('emissive') },
        values
      );
    const stages = createStageList<unknown, unknown>();
    /** Passes the previous value through. */
    const passThrough = (previous: unknown) => previous;
    stages.add({ ...feature.stage, build: passThrough });
    expect(stages.list().map((stage) => stage.slot)).toEqual(['bloom']);
    expect(stages.remove('bloom')).toBeUndefined();
    expect(stages.list()).toEqual([]);
    expect(stages.remove('bloom')).toBeInstanceOf(Error);
    feature.dispose();
    pass.dispose();
  });
});
