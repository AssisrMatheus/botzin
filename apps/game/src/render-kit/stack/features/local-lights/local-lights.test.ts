// T-463: the local lights in the pipeline, without a GPU. All-classic builds nothing and leaves the description, the
// resources and the scene's light set as they were; `low` builds the pool (a fixed set of point lights, no `gi`
// contribution), `medium` and up the light buffer (the `local-lights` `gi` contribution and the `localLights` frame
// input); a level change frees what it replaces after a frame, and back to classic restores everything, three times.
// The producers' sink is active exactly while a path is built.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { classic } from '@botzin/graphics-presets/preset';
import { SETTINGS } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';
import {
  HalfFloatType,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PointLight,
  Scene,
  type WebGPURenderer
} from 'three/webgpu';

import { WORLD_1_SUN } from '../../../world/world-environment.ts';
import { createGraphicsSettings } from '../../graphics-settings.ts';
import { createPipeline } from '../../pipeline.ts';
import { createSceneLighting } from '../../scene-lighting.ts';
import { selfLitOf } from '../emissive/emissive-output.ts';
import { LOCAL_LIGHTS_ID } from './local-lights.ts';
import {
  localLightParamsOf,
  localLightsNeedRebuild,
  localLightTuning,
  slotBudgetOf
} from './params.ts';
import { shapeEmitterOf } from './static-emitters.ts';

/** A renderer as far as the pipeline reads it without drawing. */
const fakeRenderer = () =>
  ({
    /** The fixture's `getOutputBufferType`. */
    getOutputBufferType: () => HalfFloatType,
    reversedDepthBuffer: false,
    shadowMap: { enabled: false, type: PCFShadowMap },
    toneMappingExposure: 1
  }) as unknown as WebGPURenderer;

/** The lights, the pipeline and its settings. */
const stage = () => {
  const renderer = fakeRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);

  scene.add(...lighting.objects);

  const pipeline = createPipeline({
    camera,
    lighting,
    preset: classic,
    renderer,
    scene
  });
  const settings = createGraphicsSettings({ target: pipeline });

  return { lighting, pipeline, scene, settings };
};

/** The point lights in a scene. */
const pointLights = (scene: Scene) =>
  scene.children.filter((child) => child instanceof PointLight).length;

/** The Shadow quality level file. */
const shadowQuality = SETTINGS.find(
  (setting) => setting.id === 'shadowQuality'
);

describe('Shadow quality levels: lights.* (shadowQuality.json)', () => {
  test('classic builds none; low the pool of 4; medium, high, ultra the buffer of 8, 16, 32', () => {
    if (shadowQuality === undefined)
      throw new Error('shadowQuality is missing');

    const params = (['classic', 'low', 'medium', 'high', 'ultra'] as const).map(
      (level) => localLightParamsOf(shadowQuality.levels[level])
    );

    expect(params).toEqual([
      undefined,
      { maxLocal: 4, mode: 'pool' },
      { maxLocal: 8, mode: 'buffer' },
      { maxLocal: 16, mode: 'buffer' },
      { maxLocal: 32, mode: 'buffer' }
    ]);
    expect(localLightsNeedRebuild(params[2], params[3])).toBe(true);
    expect(
      localLightsNeedRebuild(params[3], { maxLocal: 16, mode: 'buffer' })
    ).toBe(false);
  });

  test('the slot budget: the static share of the events, two strike slots on the buffer only', () => {
    expect(slotBudgetOf({ maxLocal: 4, mode: 'pool' }, 0.5)).toEqual({
      events: 4,
      lightning: 0,
      statics: 2
    });
    expect(slotBudgetOf({ maxLocal: 32, mode: 'buffer' }, 0.5)).toEqual({
      events: 32,
      lightning: 2,
      statics: 16
    });
  });
});

describe('the local lights in the pipeline', () => {
  // spec: docs/modern-rendering/emissives.md#outdoor-panel
  test('the outdoor panel feeds the light buffer and bloom at high and ultra only', () => {
    const { lighting, pipeline, settings } = stage();
    const emitter = shapeEmitterOf(
      'shape-material:scene/outdoor.glb#advertise',
      [1, 2, 3],
      10
    );
    const material = new MeshBasicMaterial({ name: 'advertise' });
    const weight = selfLitOf(material);

    if (
      emitter === undefined ||
      typeof weight !== 'object' ||
      !('value' in weight)
    ) {
      throw new Error('outdoor emission is missing');
    }
    pipeline.localLights.setStatics([emitter]);
    for (const level of [
      'classic',
      'low',
      'medium',
      'high',
      'ultra',
      'classic'
    ] as const) {
      const emits = level === 'high' || level === 'ultra';

      expect(settings.set('shadowQuality', level) instanceof Error).toBe(false);
      pipeline.localLights.frame();
      expect(pipeline.localLights.packed().count).toBe(emits ? 1 : 0);
      expect(weight.value).toBe(emits ? 1 : 0);
    }
    material.dispose();
    pipeline.dispose();
    lighting.dispose();
  });

  test('all-classic builds nothing and the producers keep the Classic lights', () => {
    const { lighting, pipeline, scene, settings } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();

    settings.applyToAll('classic');
    expect(pipeline.describe()).toEqual(before);
    expect(pipeline.ownedResources()).toEqual(resources);
    expect('localLights' in before).toBe(false);
    expect(lighting.localLights.active).toBe(false);
    expect(pointLights(scene)).toBe(0);
    pipeline.dispose();
    lighting.dispose();
  });

  test('low builds a fixed pool of point lights, medium the light buffer on the gi slot', () => {
    const { lighting, pipeline, scene, settings } = stage();

    expect(settings.set('shadowQuality', 'low') instanceof Error).toBe(false);
    expect(lighting.localLights.active).toBe(true);
    expect(pointLights(scene)).toBe(
      4 + Math.round(4 * localLightTuning.staticShare)
    );
    expect(
      (pipeline.describe().lightingContributions ?? []).some(
        (entry) => entry.id === LOCAL_LIGHTS_ID
      )
    ).toBe(false);
    expect(pipeline.frameInputs.get('localLights')).toBeUndefined();

    expect(settings.set('shadowQuality', 'medium') instanceof Error).toBe(
      false
    );
    expect(pointLights(scene)).toBe(0);
    expect(pipeline.describe().lightingContributions).toContainEqual({
      id: LOCAL_LIGHTS_ID,
      slot: 'gi'
    });
    expect(pipeline.frameInputs.list()).toContain('localLights');
    expect(pipeline.ownedResources()['local-lights']).toBe(1);
    pipeline.dispose();
    lighting.dispose();
  });

  test('a frame reduces the submissions to the slots and empties the sink', () => {
    const { lighting, pipeline, settings } = stage();

    settings.set('shadowQuality', 'medium');
    for (let i = 0; i < 12; i += 1) {
      lighting.localLights.submit('projectile', i, 1, 0, 4, 0.5, 0.5, 0.25, 1);
    }

    pipeline.localLights.frame();
    expect(pipeline.localLights.packed().count).toBe(8);
    expect(lighting.localLights.count()).toBe(0);
    pipeline.dispose();
    lighting.dispose();
  });

  test('a level change and back to classic restore the Classic state, three times', () => {
    const { lighting, pipeline, scene, settings } = stage();
    const before = pipeline.describe();

    for (let round = 0; round < 3; round += 1) {
      settings.set('shadowQuality', 'ultra');
      settings.set('shadowQuality', 'low');
      settings.applyToAll('classic');
      // The replaced instances are freed after the next frame (ADR 0018 Decision 5); `render` needs a GPU, so the test
      // checks the graph: nothing of the lights is left in the description, the inputs or the scene.
      expect(pipeline.describe().localLights).toBeUndefined();
      expect(pipeline.frameInputs.get('localLights')).toBeUndefined();
      expect(pointLights(scene)).toBe(0);
      expect(lighting.localLights.active).toBe(false);
    }

    expect(pipeline.describe().lightingContributions).toEqual(
      before.lightingContributions
    );
    pipeline.dispose();
    lighting.dispose();
  });

  // spec: docs/modern-rendering/emissives.md#outdoor-panel
  test('volumeStatics excludes self-lit sign emitters while keeping real lamps and lava (T-517 Part F)', () => {
    const { lighting, pipeline, settings } = stage();
    const panel = shapeEmitterOf(
      'shape-material:scene/outdoor.glb#advertise',
      [1, 2, 3],
      45
    );
    const lava = {
      colour: [1, 0.35, 0] as const,
      cutoff: 48,
      intensity: 1,
      position: [16, 12, -16] as const,
      source: 'liquid:Lava:~/data/textures/lavapool'
    };

    expect(panel).toBeDefined();
    settings.set('shadowQuality', 'ultra');
    pipeline.localLights.setStatics(
      panel === undefined ? [lava] : [panel, lava]
    );
    expect(pipeline.localLights.statics()).toHaveLength(2);
    expect(pipeline.localLights.volumeStatics()).toEqual([lava]);
    pipeline.dispose();
    lighting.dispose();
  });
});
