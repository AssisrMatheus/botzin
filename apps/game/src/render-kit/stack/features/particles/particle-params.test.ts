// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import { resolveSettings } from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, mock, test } from 'bun:test';
import { float, texture, vec3, vec4 } from 'three/tsl';
import {
  BufferGeometry,
  Color,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  Scene,
  StorageBufferAttribute,
  Texture,
  type WebGPURenderer
} from 'three/webgpu';

import { particleEmissionOf } from '../emissive/emissive-decisions.ts';
import { markModernParticle } from './particle-mark.ts';
import {
  CLASSIC_PARTICLES,
  emberCount,
  flashEnvelope,
  modernRainRule,
  particleSetupOf
} from './particle-params.ts';
import { createParticles } from './particles.ts';
import { playerSprayShape } from './player-spray.ts';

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
      gpuExtra: 0.25,
      rain: 'streaks',
      soft: 1,
      splashes: 0,
      wet: true
    });
    expect(particleSetupOf(paramsAt('high'))).toMatchObject({
      drops: 20_000,
      gpuExtra: 0.5,
      rain: 'streaks',
      soft: 1.5,
      splashes: 1024,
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

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
test('all Modern particle levels dress contact without spark pools and restore both Classic nodes', () => {
  const scene = new Scene();
  const material = new MeshBasicNodeMaterial();
  const colour = vec4(1);
  const position = vec3(0);
  material.colorNode = colour;
  material.positionNode = position;
  const shape = playerSprayShape('PlayerSplashEmitter');
  expect(playerSprayShape('WeaponSplashEmitter1')).toBeUndefined();
  if (shape === undefined) throw new Error('entry shape missing');
  markModernParticle(material, {
    blend: 'additive',
    /** No particles are required to build the material. */
    count: () => 0,
    records: new StorageBufferAttribute(new Float32Array(11), 1),
    spray: { lift: float(0.5), shape, tint: colour },
    stride: 11
  });
  const mesh = new Mesh(new BufferGeometry(), material);
  scene.add(mesh);
  const particles = createParticles({
    /** Accepts the optional weather stage. */
    addStage: () => undefined,
    ambient: { color: new Color(), intensity: 1 },
    camera: new PerspectiveCamera(),
    inputs: {
      /** Uses the no-prepass variant. */
      get: () => undefined
    },
    /** Releases the weather stage. */
    removeStage: () => undefined,
    renderer: {} as WebGPURenderer,
    scene,
    /** This fixture has no ripple field. */
    stamp: () => false,
    sunColour: new Color()
  });
  for (const level of ['low', 'medium', 'high', 'ultra']) {
    particles.set(particleSetupOf(paramsAt(level)));
    expect(material.positionNode).not.toBe(position);
    expect(material.colorNode).not.toBe(colour);
    expect(particles.describe().embers).toBe(0);
  }
  particles.set(CLASSIC_PARTICLES);
  expect(material.positionNode).toBe(position);
  expect(material.colorNode).toBe(colour);
  expect(particles.ownedResources()).toBe(0);
  particles.dispose();
  mesh.geometry.dispose();
  material.dispose();
});

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
describe('Fire-only ember gating (T-517)', () => {
  test('a layer takes its class from its particle datablock, the one table (fxdata.cs keys)', () => {
    // `WeaponExplosionFireEmitter6` emits `WeaponExplosionFire1` (fxdata.cs): the layer is built with that particle's class.
    expect(particleEmissionOf('WeaponExplosionFire1')).toBe('fire');
    expect(particleEmissionOf('WeaponBoltParticle5')).toBe('trail');
  });

  test('attaches embers strictly to additive fire layers, zero on smoke/mist/bubbles/plumes/trails, and scales count by level', () => {
    const depth = texture(new Texture());
    const scene = new Scene();
    // Each layer as the effects build it: the emission class of its particle datablock (`particleEmissionOf`), or none.
    const layers = [
      { blend: 'additive' as const, name: 'particles:AcidSmokeEmitter:0' },
      { blend: 'additive' as const, name: 'particles:BubblesEmitter:0' },
      {
        blend: 'additive' as const,
        emission: 'plume' as const,
        name: 'particles:VolcanoSmokeEmitter:0'
      },
      {
        blend: 'additive' as const,
        emission: 'trail' as const,
        name: 'particles:WeaponBoltEmitter5'
      },
      {
        blend: 'additive' as const,
        emission: 'smoke' as const,
        name: 'particles:WeaponExplosionSmokeEmitter1'
      },
      {
        blend: 'inverse-alpha' as const,
        emission: 'fire' as const,
        name: 'particles:WeaponExplosionFireEmitter2'
      },
      {
        blend: 'additive' as const,
        emission: 'fire' as const,
        name: 'particles:WeaponExplosionFireEmitter1'
      }
    ];
    const meshes: Mesh[] = [];

    for (const entry of layers) {
      const material = new MeshBasicNodeMaterial();

      material.colorNode = vec4(1, 0.5, 0.1, 1);
      markModernParticle(material, {
        blend: entry.blend,
        ...('emission' in entry ? { emission: entry.emission } : {}),
        /** No live particles needed to attach or skip the ember pool. */
        count: () => 0,
        records: new StorageBufferAttribute(new Float32Array(9), 1),
        stride: 9
      });
      const mesh = new Mesh(new BufferGeometry(), material);

      mesh.name = entry.name;
      scene.add(mesh);
      meshes.push(mesh);
    }

    const particles = createParticles({
      /** Accepts the optional weather stage. */
      addStage: () => undefined,
      ambient: { color: new Color(), intensity: 1 },
      camera: new PerspectiveCamera(),
      inputs: {
        /** Supplies the pre-pass depth for ember soft fade. */
        get: (name) => (name === 'prePassDepth' ? depth : undefined)
      },
      /** Releases the weather stage. */
      removeStage: () => undefined,
      renderer: {} as WebGPURenderer,
      scene,
      /** No water ripple field in this fixture. */
      stamp: () => false,
      sunColour: new Color()
    });

    const expectedByLevel = [
      { fire: 0, level: 'low' },
      { fire: 256, level: 'medium' },
      { fire: 512, level: 'high' },
      { fire: 1024, level: 'ultra' }
    ] as const;

    for (const { fire, level } of expectedByLevel) {
      particles.set(particleSetupOf(paramsAt(level)));
      expect(particles.describe().embers).toBe(fire);
      expect(particles.describe().embersByClass).toEqual({
        fire,
        none: 0,
        plume: 0,
        smoke: 0,
        trail: 0
      });
    }

    particles.set(CLASSIC_PARTICLES);
    expect(particles.describe().embers).toBe(0);
    expect(particles.ownedResources()).toBe(0);
    particles.dispose();
    for (const mesh of meshes) {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicNodeMaterial).dispose();
    }
    depth.value.dispose();
  });
});
