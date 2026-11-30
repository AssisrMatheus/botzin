import { modern } from '@botzin/graphics-presets/preset';
import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera, Scene } from 'three/webgpu';

import { createStageList } from '../pipeline-stages.ts';
import { bloomLevers, bloomParams } from './bloom-params.ts';
import {
  BLOOM_KNEE_SHARE,
  BLOOM_TARGETS,
  bloomFeature,
  bloomKneeShare,
  bloomMipWeights
} from './bloom.ts';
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

// spec: docs/modern-rendering/lens-effects.md#bloom-intensity
describe('bloom as an accent (T-517)', () => {
  test('the mip weights sum to one at every radius and favour the fine mips', () => {
    const out = [0, 0, 0, 0, 0];
    for (const radius of [0, 0.1, 0.3, 0.5, 0.9, 1]) {
      bloomMipWeights(radius, out);
      expect(out.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 9);
      for (let index = 1; index < out.length; index += 1) {
        expect(out[index] ?? 0).toBeLessThanOrEqual(out[index - 1] ?? 0);
      }
    }
    expect(bloomMipWeights(0, out)).toEqual([1, 0, 0, 0, 0]);
    expect(bloomMipWeights(1, out)).toEqual([0.2, 0.2, 0.2, 0.2, 0.2]);
    // The default radius keeps more than two thirds of the glow in the finest mip and under 5 % in the widest two.
    const defaults = bloomMipWeights(bloomLevers.defaults.radius, out);
    expect(defaults[0]).toBeGreaterThan(0.66);
    expect((defaults[3] ?? 0) + (defaults[4] ?? 0)).toBeLessThan(0.05);
  });
  test('the knee keeps everything well below the threshold out and passes the excess above it', () => {
    const threshold = bloomLevers.defaults.threshold;
    const knee = threshold * BLOOM_KNEE_SHARE;
    expect(bloomKneeShare(threshold - knee, threshold)).toBe(0);
    expect(bloomKneeShare(0.2, threshold)).toBe(0);
    expect(bloomKneeShare(threshold, threshold)).toBeGreaterThan(0);
    const bright = threshold * 4;
    expect(bloomKneeShare(bright, threshold)).toBeCloseTo(
      (bright - threshold) / bright,
      9
    );
  });
  test('the defaults are an accent: threshold near display white, strength under one', () => {
    expect(bloomLevers.defaults.threshold).toBeGreaterThanOrEqual(0.8);
    expect(bloomLevers.defaults.strength).toBeLessThan(1);
    expect(bloomLevers.defaults.radius).toBeLessThanOrEqual(0.35);
    // The Modern preset carries the same values (Bloom intensity 1 resolves to them).
    expect(modern.features.bloom).toEqual({ ...bloomLevers.defaults });
  });
  test('the feature reports the normalised weights it applies', () => {
    const pass = scenePassFeature.create(
      { camera: new PerspectiveCamera(), scene: new Scene() },
      { emissive: true, msaaSamples: 4 }
    );
    const feature = bloomFeature.create(
      { emissive: pass.scenePass.getTextureNode('emissive') },
      { ...bloomLevers.defaults }
    );
    const described = feature.describe();
    expect(
      described.mipWeights.reduce((sum, weight) => sum + weight, 0)
    ).toBeCloseTo(1, 9);
    expect(described.knee).toBeCloseTo(
      bloomLevers.defaults.threshold * BLOOM_KNEE_SHARE,
      9
    );
    feature.dispose();
    pass.dispose();
    Object.assign(bloomParams, bloomLevers.defaults);
  });
});
