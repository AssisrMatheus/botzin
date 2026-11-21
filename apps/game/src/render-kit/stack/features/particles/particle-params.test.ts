// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import { resolveSettings } from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, mock, test } from 'bun:test';
import { texture } from 'three/tsl';
import {
  Color,
  PerspectiveCamera,
  Scene,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import {
  CLASSIC_PARTICLES,
  emberCount,
  flashEnvelope,
  modernRainRule,
  particleSetupOf
} from './particle-params.ts';
import { createParticles } from './particles.ts';

/** The params of one Particle quality level over all-classic. */
const paramsAt = (level: string) => {
  const resolved = resolveSettings({ particleQuality: level });

  if (resolved instanceof SettingsError) throw resolved;

  return resolved.params;
};

describe('Particle quality (T-465)', () => {
  test('classic builds nothing', () => {
    expect(particleSetupOf(paramsAt('classic'))).toEqual(CLASSIC_PARTICLES);
  });

  test('each level reads the tiers table', () => {
    // Low is a cheaper streak variant since round 2 (the composite cost 0.7 ms at 1440p).
    expect(particleSetupOf(paramsAt('low'))).toMatchObject({
      drops: 3000,
      gpuExtra: 0,
      lit: true,
      rain: 'streaks',
      soft: 0,
      wet: false
    });
    expect(particleSetupOf(paramsAt('medium'))).toMatchObject({
      drops: 8000,
      gpuExtra: 0.5,
      rain: 'streaks',
      soft: 1,
      splashes: 0,
      wet: true
    });
    expect(particleSetupOf(paramsAt('ultra'))).toMatchObject({
      drops: 40_000,
      gpuExtra: 1,
      rain: 'streaks+far',
      splashes: 4096
    });
  });

  test('soft particles and splashes derive the pre-pass; low does not', () => {
    expect(paramsAt('low')['prePass.scale']).toBeNull();
    expect(paramsAt('medium')['prePass.scale']).toBe(0.5);
  });

  test('the spark pool is whole workgroups', () => {
    expect(emberCount(1) % 64).toBe(0);
    expect(emberCount(0.5)).toBe(emberCount(1) / 2);
    expect(emberCount(0)).toBe(0);
  });

  test("the Modern rain keeps the map's rule and moves only the count and box", () => {
    const heavy = {
      boxHeight: 50,
      boxWidth: 50,
      dropSize: 0.75,
      numDrops: 1500
    };

    expect(modernRainRule(heavy, 8000)).toEqual({
      boxHeight: 40,
      boxWidth: 40,
      dropSize: 0.75,
      numDrops: 8000
    });
  });

  test('the flash envelope rises in 30 ms, falls, and caps at 1.5', () => {
    expect(flashEnvelope([0], -0.01)).toBe(0);
    expect(flashEnvelope([0], 0.03)).toBeCloseTo(1, 6);
    expect(flashEnvelope([0], 0.09)).toBeCloseTo(Math.exp(-1), 6);
    expect(flashEnvelope([0, 0, 0], 0.03)).toBe(1.5);
  });
});

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
test('snow and liquid rain build independent Ultra weather in the same scene', () => {
  const depth = texture(new Texture());
  const scene = new Scene();
  const particles = createParticles({
    /** Accepts the liquid weather stage. */
    addStage: () => undefined,
    ambient: { color: new Color(), intensity: 1 },
    camera: new PerspectiveCamera(),
    inputs: {
      /** Supplies the scene pre-pass texture. */
      get: () => depth
    },
    /** Releases the stage when returning to Classic. */
    removeStage: () => undefined,
    renderer: {} as WebGPURenderer,
    scene,
    /** No water ripple field in this scene. */
    stamp: () => false,
    sunColour: new Color()
  });
  particles.attachSnow(() => undefined);
  particles.set(particleSetupOf(paramsAt('ultra')));
  expect(particles.describe()).toMatchObject({
    rain: 'none',
    snow: 1,
    splashes: 0,
    weatherStage: false
  });
  const setMode = mock(() => undefined);
  particles.attachRain({ fallSpeed: 10, setMode });
  expect(setMode).toHaveBeenCalledWith(
    expect.objectContaining({ drops: 40000, kind: 'streaks' })
  );
  expect(particles.describe()).toMatchObject({
    rain: 'streaks+far',
    snow: 1,
    splashes: 4096,
    weatherStage: true
  });
  expect(scene.getObjectByName('rain:splashes')).toBeDefined();
  expect(scene.getObjectByName('rain:composite:40')).toBeDefined();
  particles.set(CLASSIC_PARTICLES);
  expect(scene.children).toHaveLength(0);
  expect(particles.ownedResources()).toBe(0);
  particles.dispose();
  depth.value.dispose();
});
