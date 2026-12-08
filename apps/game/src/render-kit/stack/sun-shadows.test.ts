// T-454: the sun shadow in the pipeline, without a GPU. All-classic builds nothing and leaves the Classic description,
// resources, sun and renderer as they were; each Shadow quality level puts its cascades on the sun with its values and,
// on `high` and `ultra`, the contact shadows on the `lighting` seam; a level change replaces the cascades (the sun's
// light node is told, so materials rebuild); back to classic restores the Classic state, three times over.
// spec: docs/modern-rendering/lighting-shadows.md#sun-shadows-as-built
import { classic } from '@botzin/graphics-presets/preset';
import { describe, expect, test } from 'bun:test';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { texture } from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  DepthTexture,
  HalfFloatType,
  Mesh,
  MeshStandardNodeMaterial,
  NodeUpdateType,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  type WebGPURenderer
} from 'three/webgpu';

import { WORLD_1_SUN } from '../world/world-environment.ts';
import { ContactShadowNode } from './features/contact-shadows.ts';
import { shadowLevers } from './features/sun-shadow-params.ts';
import { CONTACT_SHADOW_ID } from './features/sun-shadows.ts';
import { createGraphicsSettings } from './graphics-settings.ts';
import { createPipeline } from './pipeline.ts';
import { createSceneLighting } from './scene-lighting.ts';

/** A renderer as far as the pipeline reads it without drawing. */
const fakeRenderer = () =>
  ({
    /** The WebGPU backend, as three.js marks it. */
    backend: { isWebGPUBackend: true },
    /** The fixture's `getOutputBufferType`. */
    getOutputBufferType: () => HalfFloatType,
    reversedDepthBuffer: false,
    shadowMap: { enabled: false, type: PCFShadowMap },
    toneMappingExposure: 1
  }) as unknown as WebGPURenderer;

/** The lights, one registered caster and receiver, the pipeline and its settings. */
const stage = () => {
  const renderer = fakeRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 2000);
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);
  const caster = new Mesh(new BoxGeometry(), new MeshStandardNodeMaterial());

  scene.add(...lighting.objects, caster);
  lighting.register(caster, { cast: true, receive: true });

  const pipeline = createPipeline({
    camera,
    lighting,
    preset: classic,
    renderer,
    scene
  });
  const settings = createGraphicsSettings({ target: pipeline });

  return { caster, lighting, pipeline, renderer, scene, settings };
};

/** The level values the description must show (quality-tiers.md, "Shadows and local lights"). */
const LEVELS = {
  high: {
    cascades: 3,
    contact: 0.5,
    distance: 180,
    fade: true,
    filter: 'pcf-wide',
    mapSize: 2048
  },
  low: {
    cascades: 1,
    contact: null,
    distance: 40,
    fade: false,
    filter: 'pcf',
    mapSize: 1024
  },
  medium: {
    cascades: 2,
    contact: null,
    distance: 80,
    fade: true,
    filter: 'pcf',
    mapSize: 1024
  },
  ultra: {
    cascades: 4,
    contact: 1,
    distance: 300,
    fade: true,
    filter: 'pcss',
    mapSize: 2048
  }
} as const;

describe('the sun shadow in the pipeline', () => {
  test('all-classic builds nothing: the description, the resources, the sun and the renderer stay as they were', () => {
    const { caster, lighting, pipeline, renderer, settings } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();

    expect(pipeline.setShadows(undefined)).toBeUndefined();
    settings.applyToAll('classic');
    expect(pipeline.describe()).toEqual(before);
    expect(pipeline.ownedResources()).toEqual(resources);
    expect('shadows' in before).toBe(false);
    expect(lighting.sun.castShadow).toBe(false);
    expect(lighting.sun.shadow.shadowNode).toBeUndefined();
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(caster.castShadow).toBe(false);
    pipeline.dispose();
    lighting.dispose();
  });

  test('each level puts its cascades on the sun; high and ultra add the contact shadows to the lighting seam', () => {
    for (const [level, values] of Object.entries(LEVELS)) {
      const { caster, lighting, pipeline, renderer, settings } = stage();
      const lens = new Mesh(
        caster.geometry,
        new MeshStandardNodeMaterial({ blending: AdditiveBlending })
      );

      caster.add(lens);
      const report = settings.set('shadowQuality', level);

      expect(report instanceof Error).toBe(false);

      const described = pipeline.describe();

      expect(described.shadows).toMatchObject({
        ...values,
        staticSunShadow: 'not-built',
        terrainCasts: true
      });
      expect(lighting.sun.shadow.shadowNode).toBeInstanceOf(CSMShadowNode);
      expect(lighting.sun.shadow.mapSize.x).toBe(values.mapSize);
      expect(lighting.sun.castShadow).toBe(true);
      expect(renderer.shadowMap.enabled).toBe(true);
      expect(renderer.shadowMap.type).toBe(PCFShadowMap);
      expect(caster.castShadow).toBe(true);
      expect(lens.castShadow).toBe(false);
      expect(caster.receiveShadow).toBe(true);
      expect(pipeline.ownedResources()['sun-shadows']).toBe(
        values.cascades + (values.contact === null ? 0 : 3)
      );
      // The `shadow` slot only: the level's local lights add their own `gi` contribution (T-463).
      expect(
        (described.lightingContributions ?? []).filter(
          (entry) => entry.slot === 'shadow'
        )
      ).toEqual(
        values.contact === null
          ? []
          : [{ id: CONTACT_SHADOW_ID, slot: 'shadow' }]
      );
      pipeline.dispose();
      lighting.dispose();
    }
  });

  test('a level change replaces the cascades and tells the sun; classic puts the Classic state back, three times', () => {
    const { caster, lighting, pipeline, renderer, settings } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();
    let disposeEvents = 0;

    lighting.sun.addEventListener('dispose', () => {
      disposeEvents += 1;
    });

    for (let cycle = 0; cycle < 3; cycle += 1) {
      settings.set('shadowQuality', 'low');

      const low = lighting.sun.shadow.shadowNode;

      settings.set('shadowQuality', 'ultra');

      const ultra = lighting.sun.shadow.shadowNode;

      expect(ultra).not.toBe(low);
      expect(pipeline.describe().shadows).toMatchObject({
        cascades: 4,
        filter: 'pcss'
      });
      settings.applyToAll('classic');
      expect(pipeline.describe()).toEqual(before);
      expect(pipeline.ownedResources()).toEqual(resources);
      expect(lighting.sun.shadow.shadowNode).toBeUndefined();
      expect(lighting.sun.castShadow).toBe(false);
      expect(renderer.shadowMap.enabled).toBe(false);
      expect(caster.castShadow).toBe(false);
    }

    // Each replaced or dropped cascade set tells the sun's light node (low -> ultra, ultra -> classic).
    expect(disposeEvents).toBe(6);
    pipeline.dispose();
    lighting.dispose();
  });

  test('the same level with a new distance is live: the cascades stay and take the new far end', () => {
    const { lighting, pipeline } = stage();
    const params = {
      cascades: 2,
      contactScale: null,
      distance: 80,
      fade: true,
      filter: 'pcf',
      mapSize: 1024,
      terrainHorizon: true
    } as const;

    pipeline.setShadows(params);

    const node = lighting.sun.shadow.shadowNode as unknown as CSMShadowNode;

    pipeline.setShadows({ ...params, distance: 140 });
    expect(lighting.sun.shadow.shadowNode as unknown).toBe(node);
    expect(node.maxFar).toBe(140);
    expect(pipeline.describe().shadows).toMatchObject({ distance: 140 });
    pipeline.dispose();
    lighting.dispose();
  });

  test('contact shadows need the pre-pass: without it the level is refused and nothing changes', () => {
    const { lighting, pipeline } = stage();
    const before = pipeline.describe();
    const refused = pipeline.setShadows({
      cascades: 3,
      contactScale: 0.5,
      distance: 180,
      fade: true,
      filter: 'pcf-wide',
      mapSize: 2048,
      terrainHorizon: true
    });

    expect(refused).toBeInstanceOf(Error);
    expect(pipeline.describe()).toEqual(before);
    pipeline.dispose();
    lighting.dispose();
  });

  test('the tuning levers write the pipeline tuning, starting from the group defaults', () => {
    const { lighting, pipeline, settings } = stage();

    expect(settings.shadowTuning()).toEqual(shadowLevers.defaults);
    settings.set('shadowQuality', 'medium');
    settings.setShadowTuning({ softness: 0.3 });
    expect(pipeline.shadowTuning().softness).toBe(0.3);
    pipeline.dispose();
    lighting.dispose();
  });

  // T-454 attempt 2: registering casters while shadows are off only records the role.
  test('registering casters at all-classic touches no mesh flag and no material', () => {
    const { lighting, pipeline } = stage();
    const extra = new Mesh(new BoxGeometry(), new MeshStandardNodeMaterial());
    const version = extra.material.version;

    lighting.register(extra, { cast: true, receive: true });
    expect(extra.castShadow).toBe(false);
    expect(extra.receiveShadow).toBe(false);
    expect(extra.material.version).toBe(version);
    pipeline.dispose();
    lighting.dispose();
  });

  // T-454 attempt 2: the contact pass never draws from a material (nested in the scene pass it broke world_4).
  test('the contact pass has no updateBefore of its own and materials read a plain texture', () => {
    const { lighting, pipeline } = stage();
    const node = new ContactShadowNode(
      texture(new DepthTexture(4, 4)),
      new PerspectiveCamera(),
      lighting.sun
    );

    expect(node.updateBeforeType).toBe(NodeUpdateType.NONE);
    expect(node.output.isTexture).toBe(true);
    expect(
      'updateBefore' in texture(node.output) &&
        texture(node.output).updateBeforeType
    ).toBe(NodeUpdateType.NONE);
    node.dispose();
    pipeline.dispose();
    lighting.dispose();
  });
});
