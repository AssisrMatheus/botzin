// Pins the Modern fog's lifecycle (T-455): what each Volumetrics level installs, that every return to `classic` puts the
// very same Classic node, haze and material state back, the underwater medium in place of the flat filter, and the
// graphics settings handing the fog its setup.
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
import { applyToAll } from '@botzin/graphics-presets/resolve-settings';
import { describe, expect, test } from 'bun:test';
import {
  AdditiveBlending,
  Color,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Scene,
  Vector3
} from 'three/webgpu';

import {
  createUnderwaterSync,
  UNDERWATER_FILTER_ID
} from '../world/underwater-filter.ts';
import { fogFeature } from './features/fog.ts';
import { createGraphicsSettings } from './graphics-settings.ts';
import { markModernFog } from './world-fog-layers-node.ts';
import {
  CLASSIC_FOG,
  type FogSetup,
  fogSetupOf,
  IDENTITY_TUNING
} from './world-fog-layers.ts';

/** swamp's `Sky` fog (`swamp.mis:34-43`): a live volume from 10 to 41 m. */
const SWAMP = {
  fogColor: [0.4, 0.4, 0.5],
  fogDistance: 200,
  fogVolumes: [
    { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
  ],
  visibleDistance: 500
} as const;

/** A sun light's colour and position, as the scene lighting's `DirectionalLight` holds them. */
const SUN = {
  color: new Color(1, 0.9, 0.8),
  position: new Vector3(0.3, 0.6, 0.7)
};

/** The setup a level resolves to. */
const levelSetup = (level: 'classic' | 'high' | 'low' | 'medium' | 'ultra') => {
  const settings = createGraphicsSettings({
    target: {
      /** Accepts every feature set. */
      setFeatures: () => undefined
    }
  });

  settings.applyToAll(level);

  return fogSetupOf(settings.current().params);
};

/** A scene with one marked water-like material, one marked sky band and one plain fogged material. */
const stage = () => {
  const scene = new Scene();
  const geometry = new PlaneGeometry(1, 1);
  const water = markModernFog(new MeshBasicNodeMaterial(), 'fog');
  const band = markModernFog(new MeshBasicNodeMaterial(), 'classic-only');
  const particles = markModernFog(
    new MeshBasicNodeMaterial({ blending: AdditiveBlending }),
    'fog'
  );
  const plain = new MeshBasicNodeMaterial();

  water.fog = false;
  band.fog = false;
  particles.fog = false;
  scene.add(
    new Mesh(geometry, water),
    new Mesh(geometry, band),
    new Mesh(geometry, particles),
    new Mesh(geometry, plain)
  );

  return { band, particles, plain, scene, water };
};

describe('the Volumetrics levels (quality-tiers.md, fog.md "Parameters")', () => {
  test('classic is the original fog; low and medium the two evaluators; high and ultra ask for the fog volume (T-462)', () => {
    expect(levelSetup('classic')).toEqual(CLASSIC_FOG);
    expect(levelSetup('low')).toEqual({
      evaluator: 'closed-form',
      maxLayers: 2,
      model: 'layers',
      requested: 'closed-form'
    });
    expect(levelSetup('medium')).toEqual({
      evaluator: 'march',
      maxLayers: 3,
      model: 'layers',
      requested: 'march'
    });
    expect(levelSetup('high')).toEqual({
      evaluator: 'volume',
      maxLayers: 4,
      model: 'layers',
      requested: 'volume'
    });
    expect(levelSetup('ultra')).toEqual({
      evaluator: 'volume',
      maxLayers: 6,
      model: 'layers',
      requested: 'volume'
    });
  });

  test('the graphics settings hand the fog its setup on every change, and only a refused fog undoes the change', () => {
    const fogs: FogSetup[] = [];
    let refuse = false;
    const settings = createGraphicsSettings({
      target: {
        /** Accepts every feature set. */
        setFeatures: () => undefined,
        /** Records the setup; refuses when asked to. */
        setFog: (fog) => {
          fogs.push(fog);

          return refuse ? new Error('refused') : undefined;
        }
      }
    });

    settings.set('volumetricsQuality', 'low');
    settings.set('volumetricsQuality', 'high');
    refuse = true;
    expect(settings.set('volumetricsQuality', 'medium')).toBeInstanceOf(Error);
    expect(settings.get('volumetricsQuality')).toBe('high');
    expect(fogs.map((fog) => fog.requested)).toEqual([
      'closed-form',
      'volume',
      'march'
    ]);
    expect(applyToAll('classic').volumetricsQuality).toBe('classic');
  });
});

describe('the fog feature', () => {
  test('Classic reports the original model (fog.md oracle 8)', () => {
    const feature = fogFeature.create(SWAMP);

    feature.install(new Scene());
    expect(feature.describe()).toEqual({ model: 'original' });
    expect(feature.setModel(CLASSIC_FOG, SUN)).toBeUndefined();
    expect(feature.describe()).toEqual({ model: 'original' });
    expect(feature.ownedResources()).toBe(1);
    feature.dispose();
  });

  test('every level installs its node and three returns to classic restore the Classic node, haze and materials', () => {
    const feature = fogFeature.create(SWAMP);
    const { band, particles, plain, scene, water } = stage();

    feature.install(scene);

    const classicNode = scene.fogNode;
    // A point 300 m away, 20 m above a camera at 15 m: inside swamp's volume and past its fog distance.
    const classicHaze = feature.model.hazeAt(15, 300, 20);

    expect(classicHaze).toBeGreaterThan(0.5);

    for (let round = 0; round < 3; round += 1) {
      for (const level of ['low', 'medium', 'high', 'ultra'] as const) {
        const before = scene.fogNode;

        expect(feature.setModel(levelSetup(level), SUN)).toBeUndefined();
        expect(scene.fogNode).not.toBe(classicNode);
        expect(scene.fogNode).not.toBe(before);
        expect(feature.ownedResources()).toBe(2);
        // The Classic haze reads 0 for every self-fogging consumer while the layers draw the fog.
        expect(feature.model.hazeAt(15, 300, 20)).toBe(0);
        expect(water.fog).toBe(true);
        expect(particles.fog).toBe(true);
        expect(band.visible).toBe(false);
        expect(plain.fog).toBe(true);
      }

      expect(feature.describe()).toEqual({
        evaluator: 'march',
        fallback: 'the fog volume is not built: the march draws the layers',
        // The seeded distance and volume layers, plus the map look's valley haze (T-467).
        layers: 3,
        model: 'layers',
        requested: 'volume',
        submerged: false
      });
      expect(feature.setModel(CLASSIC_FOG, SUN)).toBeUndefined();
      expect(scene.fogNode).toBe(classicNode);
      expect(feature.ownedResources()).toBe(1);
      expect(feature.model.hazeAt(15, 300, 20)).toBe(classicHaze);
      expect(water.fog).toBe(false);
      expect(particles.fog).toBe(false);
      expect(band.visible).toBe(true);
      expect(feature.describe()).toEqual({ model: 'original' });
    }

    feature.dispose();
    expect(scene.fogNode).toBeNull();
  });

  test('the same setup changes nothing; the fog levers move the Classic ramp only through setFog', () => {
    const feature = fogFeature.create(SWAMP);
    const scene = new Scene();

    feature.install(scene);
    feature.setModel(levelSetup('low'), SUN);

    const node = scene.fogNode;

    expect(feature.setModel(levelSetup('low'), SUN)).toBeUndefined();
    expect(scene.fogNode).toBe(node);
    // A lever write while Modern keeps the Classic haze at 0, and lands once Classic is back.
    feature.model.setFog({
      color: [0.4, 0.4, 0.5],
      distance: 100,
      visibleDistance: 500
    });
    expect(feature.model.hazeAt(200, 300, 0)).toBe(0);
    feature.setModel(CLASSIC_FOG, SUN);
    expect(feature.model.rampAt(300)).toBeCloseTo(1 - (1 - 200 / 400) ** 2, 12);
    expect(feature.model.modern.look().layers[0]?.start).toBe(100);
    feature.dispose();
  });

  // spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
  // T-455 guard (validator mutation M6): the sky backdrop, hidden in Classic, is drawn and fogged under the Modern fog;
  // kept hidden, world_4's hard horizon line comes back, and the frame-level oracle did not see it.
  test('the sky backdrop is shown and fogged under the Modern fog and hidden again in Classic', () => {
    const feature = fogFeature.create(SWAMP);
    const scene = new Scene();
    const backdrop = markModernFog(new MeshBasicNodeMaterial(), 'sky-backdrop');

    backdrop.visible = false;
    backdrop.fog = false;
    scene.add(new Mesh(new PlaneGeometry(1, 1), backdrop));
    feature.install(scene);

    for (const level of ['low', 'medium'] as const) {
      feature.setModel(levelSetup(level), SUN);
      expect(backdrop.visible).toBe(true);
      expect(backdrop.fog).toBe(true);
      feature.setModel(CLASSIC_FOG, SUN);
      expect(backdrop.visible).toBe(false);
      expect(backdrop.fog).toBe(false);
    }

    feature.dispose();
  });

  // T-460 fix: the sky built after the fog level (Clouds after Volumetrics) is fogged as one built before it.
  test('a marked part added while the Modern fog draws is fogged at once, and put back by Classic', () => {
    for (const order of ['fog-first', 'sky-first'] as const) {
      const feature = fogFeature.create(SWAMP);
      const scene = new Scene();
      const sky = markModernFog(new MeshBasicNodeMaterial(), 'sky');
      const mesh = new Mesh(new PlaneGeometry(1, 1), sky);

      sky.fog = false;
      feature.install(scene);
      if (order === 'sky-first') scene.add(mesh);
      feature.setModel(levelSetup('medium'), SUN);
      if (order === 'fog-first') scene.add(mesh);
      expect(sky.fog).toBe(true);
      // Removed (its material may be shared with parts still drawn), it stays fogged until Classic puts it back.
      scene.remove(mesh);
      expect(sky.fog).toBe(true);
      feature.setModel(CLASSIC_FOG, SUN);
      expect(sky.fog).toBe(false);
      // Back in Classic, a part added stays as built.
      scene.remove(mesh);
      scene.add(mesh);
      expect(sky.fog).toBe(false);
      feature.dispose();
    }
  });

  test('the levers tune the layers and the underwater switch writes values only', () => {
    const feature = fogFeature.create(SWAMP);
    const { modern } = feature.model;

    modern.setTuning({ ...IDENTITY_TUNING, densityScale: 2, marchSteps: 40 });
    expect(modern.look().layers[1]?.density).toBeCloseTo(2 / 15, 12);
    expect(modern.uniforms.marchSteps.value).toBe(16);
    expect(modern.uniforms.slots[1]?.shape.value.y).toBeCloseTo(2 / 15, 6);
    modern.setSubmerged(true);
    expect(modern.uniforms.slots[0]?.shape.value.y).toBeCloseTo(0.015, 6);
    expect(modern.uniforms.slots[0]?.shape.value.w).toBe(1);
    expect(modern.uniforms.slots[1]?.shape.value.y).toBe(0);
    modern.setSubmerged(false);
    expect(modern.uniforms.slots[1]?.shape.value.y).toBeCloseTo(2 / 15, 6);
  });
});

describe('the underwater medium replaces the flat filter under the Modern fog (fog.md oracle 5)', () => {
  /** A pipeline that records stage calls, and a medium whose Modern state the test flips. */
  const rig = () => {
    const calls: string[] = [];
    const state = { modern: false, submerged: [] as boolean[] };
    const sync = createUnderwaterSync(
      {
        /** Records an add. */
        addStage: (stage) => {
          calls.push(`add:${stage.id}`);

          return undefined;
        },
        /** Records a removal. */
        removeStage: (id) => {
          calls.push(`remove:${id}`);

          return undefined;
        }
      },
      {
        /** Whether the layers are drawn. */
        active: () => state.modern,
        /** Records the switch. */
        setSubmerged: (submerged) => {
          state.submerged.push(submerged);
        }
      }
    );

    return { calls, state, sync };
  };

  test('Classic keeps the filter; Modern switches the layer list on the frame the eye crosses, and never both', () => {
    const { calls, state, sync } = rig();

    sync.sync('water');
    expect(calls).toEqual([`add:${UNDERWATER_FILTER_ID}`]);
    state.modern = true;
    sync.sync('water');
    expect(calls).toEqual([
      `add:${UNDERWATER_FILTER_ID}`,
      `remove:${UNDERWATER_FILTER_ID}`
    ]);
    expect(state.submerged.at(-1)).toBe(true);
    expect(sync.isOn()).toBe(false);
    sync.sync('water');
    sync.sync('none');
    expect(state.submerged.at(-1)).toBe(false);
    sync.sync('lava');
    expect(calls.at(-1)).toBe(`add:${UNDERWATER_FILTER_ID}`);
    expect(sync.isOn()).toBe(true);
    expect(state.submerged.at(-1)).toBe(false);
  });
});
