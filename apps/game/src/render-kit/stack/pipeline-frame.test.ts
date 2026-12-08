// T-453: the frame backbone in the pipeline, without a GPU. All-classic builds nothing and leaves the Classic description
// and lights exactly as they were; a Modern mix builds the pre-pass, the pyramid, MRT velocity and the real-time lighting
// model, and switching back puts the Classic frame back, three times over (ADR 0018 Decision 5, frame.md "Oracles every
// feature task carries" 2, without the GPU half). The live half is the narrow real-GPU smoke of T-453.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
import { classic } from '@botzin/graphics-presets/preset';
import { describe, expect, test } from 'bun:test';
import {
  AmbientLight,
  BoxGeometry,
  DirectionalLight,
  Group,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  type WebGPURenderer
} from 'three/webgpu';

import { convertNodeMaterials } from '../shapes/node-materials.ts';
import { WORLD_1_SUN } from '../world/world-environment.ts';
import {
  depthPyramidFeature,
  levelSize,
  pyramidLevels
} from './features/depth-pyramid.ts';
import { prePassFeature } from './features/pre-pass.ts';
import {
  builtPyramidLevels,
  PYRAMID_MIN_SIDE
} from './features/pyramid-size.ts';
import { CLASSIC_FRAME, type FrameSetup } from './frame-setup.ts';
import { createGraphicsSettings } from './graphics-settings.ts';
import { createPipeline } from './pipeline.ts';
import { REALTIME_LIGHT_INTENSITY } from './realtime-lambert.ts';
import { createSceneLighting } from './scene-lighting.ts';

/** Every piece on. */
const FULL: FrameSetup = {
  depthPyramid: true,
  lightingModel: 'realtime',
  prePassScale: 1,
  velocity: true
};

/** A renderer as far as the pipeline reads it without drawing. */
const fakeRenderer = () =>
  ({
    /** The WebGPU backend, as three.js marks it. */
    backend: { isWebGPUBackend: true },
    /** The fixture's `getOutputBufferType`. */
    getOutputBufferType: () => HalfFloatType,
    shadowMap: { enabled: false },
    toneMappingExposure: 1
  }) as unknown as WebGPURenderer;

/** A scene with the lights, one converted shape, and the pipeline over them. */
const stage = () => {
  const renderer = fakeRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);

  scene.add(...lighting.objects);

  const shape = new Group();

  shape.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
  scene.add(shape);

  const [material] = convertNodeMaterials(shape, lighting);
  const pipeline = createPipeline({
    camera,
    lighting,
    preset: classic,
    renderer,
    scene
  });

  if (material === undefined) throw new Error('no shape material');

  return { lighting, material, pipeline, renderer, scene };
};

describe('the frame backbone in the pipeline', () => {
  // spec: docs/modern-rendering/frame.md#how-features-plug-in
  test('changing the prepared additive composite leaves the output graph intact', () => {
    const { lighting, pipeline } = stage();
    let builds = 0;

    pipeline.setExactAdditive(false);
    pipeline.addStage({
      /** Counts compositions after preparation. */
      build: (color) => {
        builds += 1;
        return color;
      },
      enabled: true,
      id: 'count',
      slot: 'display'
    });
    pipeline.setExactAdditive(true);
    pipeline.setExactAdditive(false);
    expect(builds).toBe(1);
    pipeline.dispose();
    lighting.dispose();
  });

  test('all-classic builds nothing: the description, the resources and the lights stay as they were', () => {
    const { lighting, material, pipeline, scene } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();
    const children = [...scene.children];
    const version = material.version;

    expect(pipeline.setFrame(CLASSIC_FRAME)).toBeUndefined();
    expect(pipeline.describe()).toEqual(before);
    expect(pipeline.ownedResources()).toEqual(resources);
    expect(scene.children).toEqual(children);
    expect(material.version).toBe(version);
    expect(lighting.model()).toBe('baked');
    expect(pipeline.frameInputs.list()).toEqual([]);
    expect('frame' in before).toBe(false);
    expect(before.mrt).toEqual([]);
    pipeline.dispose();
    lighting.dispose();
  });

  test('a full mix builds every piece and the real-time lights; classic puts the Classic frame back, three times', () => {
    const { lighting, material, pipeline, scene } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();
    const children = [...scene.children];
    const ambient = children.find((child) => child instanceof AmbientLight);
    const sun = children.find((child) => child instanceof DirectionalLight);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      const version = material.version;

      expect(pipeline.setFrame(FULL)).toBeUndefined();

      const built = pipeline.describe();

      expect(built.mrt).toEqual(['output', 'velocity']);
      expect(built.frame).toEqual({
        depthPyramid: { format: 'rg32float', height: 0, levels: 0, width: 0 },
        inputs: ['prePassDepth', 'prePassNormal', 'depthPyramid', 'velocity'],
        lightingModel: 'realtime',
        prePass: { mrt: ['output:normalView'], samples: 0, scale: 1 },
        velocity: true,
        view: 'off'
      });
      expect(pipeline.ownedResources()).toEqual({
        ...resources,
        'depth-pyramid': 1,
        'pre-pass': 1
      });
      // The real-time lights: the sun and a hemisphere at pi, the flat ambient silent; every tracked material rebuilds.
      expect(lighting.model()).toBe('realtime');
      expect(
        scene.children.some((child) => child instanceof HemisphereLight)
      ).toBe(true);
      expect(ambient?.intensity).toBe(0);
      expect(sun?.intensity).toBe(REALTIME_LIGHT_INTENSITY);
      expect(material.version).toBeGreaterThan(version);
      expect(lighting.describe()).toMatchObject({
        model: { ambient: 'hemisphere', bakedTerm: false, id: 'realtime' }
      });

      // A scale change is live; the same setup changes nothing.
      expect(pipeline.setFrame({ ...FULL, prePassScale: 0.5 })).toBeUndefined();
      expect(pipeline.describe().frame).toMatchObject({
        prePass: { scale: 0.5 }
      });

      expect(pipeline.setFrame(CLASSIC_FRAME)).toBeUndefined();
      expect(pipeline.describe()).toEqual(before);
      expect(pipeline.ownedResources()).toEqual(resources);
      expect(scene.children).toEqual(children);
      expect(ambient?.intensity).toBe(1);
      expect(sun?.intensity).toBe(1);
      expect(pipeline.frameInputs.list()).toEqual([]);
    }

    pipeline.dispose();
    lighting.dispose();
  });

  test('a pyramid without its pre-pass is refused and changes nothing', () => {
    const { lighting, pipeline } = stage();
    const before = pipeline.describe();

    expect(
      pipeline.setFrame({ ...CLASSIC_FRAME, depthPyramid: true })
    ).toBeInstanceOf(Error);
    expect(pipeline.describe()).toEqual(before);
    pipeline.dispose();
    lighting.dispose();
  });

  test('a debug view needs its input; dropping the input leaves the frame drawn; off removes the stage', () => {
    const { lighting, pipeline } = stage();

    expect(pipeline.setFrameView({ view: 'pyramid' })).toBeInstanceOf(Error);
    expect(pipeline.describe().stages.map((stage) => stage.id)).not.toContain(
      'frame-view'
    );
    pipeline.setFrame(FULL);
    for (const view of ['normal', 'depth', 'pyramid', 'velocity'] as const) {
      expect(pipeline.setFrameView({ level: 2, view })).toBeUndefined();
      expect(pipeline.describe().frame).toMatchObject({ view });
    }
    expect(pipeline.describe().stages.map((stage) => stage.id)).toContain(
      'frame-view'
    );
    expect(pipeline.setFrame(CLASSIC_FRAME)).toBeUndefined();
    expect(pipeline.setFrameView({ view: 'off' })).toBeUndefined();
    expect(pipeline.describe().stages.map((stage) => stage.id)).not.toContain(
      'frame-view'
    );
    pipeline.dispose();
    lighting.dispose();
  });
});

describe('the pre-pass and the pyramid features', () => {
  test('the pre-pass owns its target through three create and dispose cycles', () => {
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const feature = prePassFeature.create(
        { camera: new PerspectiveCamera(), scene: new Scene() },
        { scale: 0.5 }
      );
      let releases = 0;

      feature.prePass.renderTarget.addEventListener('dispose', () => {
        releases += 1;
      });
      expect(feature.prePass.transparent).toBe(false);
      expect(feature.prePass.name).toBe('pre-pass');
      expect(feature.describe()).toEqual({
        mrt: ['output:normalView'],
        samples: 0,
        scale: 0.5
      });
      expect(feature.update({ scale: 1 })).toBeUndefined();
      expect(feature.update({ scale: 0 })).toBeInstanceOf(Error);
      expect(feature.ownedResources()).toBe(1);
      feature.dispose();
      feature.dispose();
      expect(releases).toBe(1);
      expect(feature.ownedResources()).toBe(0);
    }
  });

  test('the pyramid frees its texture once; its levels run down to 1x1', () => {
    const prePass = prePassFeature.create(
      { camera: new PerspectiveCamera(), scene: new Scene() },
      { scale: 1 }
    );

    for (let cycle = 0; cycle < 3; cycle += 1) {
      const feature = depthPyramidFeature.create({ prePass: prePass.prePass });
      let releases = 0;

      (
        feature.input as unknown as {
          value: {
            addEventListener: (type: string, listener: () => void) => void;
          };
        }
      ).value.addEventListener('dispose', () => {
        releases += 1;
      });
      expect(feature.ownedResources()).toBe(1);
      feature.dispose();
      feature.dispose();
      expect(releases).toBe(1);
      expect(feature.ownedResources()).toBe(0);
    }

    prePass.dispose();
    expect(pyramidLevels(1280, 720)).toBe(11);
    expect(pyramidLevels(1, 1)).toBe(1);
    expect(levelSize(1280, 10)).toBe(1);
    expect(levelSize(720, 3)).toBe(90);
    expect(levelSize(5, 1)).toBe(2);
  });

  // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
  test('the built chain stops at the last level whose larger side is at least 8 (T-450 wave-B fix)', () => {
    expect(PYRAMID_MIN_SIDE).toBe(8);
    // 1280x720: level 7 is 10x5, level 8 would be 5x2.
    expect(builtPyramidLevels(1280, 720)).toBe(8);
    expect(levelSize(1280, 7)).toBeGreaterThanOrEqual(PYRAMID_MIN_SIDE);
    expect(levelSize(1280, 8)).toBeLessThan(PYRAMID_MIN_SIDE);
    // 2560x1440: levels 0 to 8 (10x5 at 8), not 0 to 11.
    expect(builtPyramidLevels(2560, 1440)).toBe(9);
    expect(builtPyramidLevels(1024, 1024)).toBe(8);
    expect(builtPyramidLevels(4, 2)).toBe(1);
  });
});

describe('the graphics settings drive the frame', () => {
  test('a setting reaches the frame through the resolver; back to classic builds nothing', () => {
    const frames: FrameSetup[] = [];
    const settings = createGraphicsSettings({
      target: {
        /** Accepts the features. */
        setFeatures: () => undefined,
        /** Records the frame. */
        setFrame: (frame) => {
          frames.push(frame);

          return undefined;
        }
      }
    });

    settings.set('shadowQuality', 'low');
    expect(frames.at(-1)).toEqual({
      ...CLASSIC_FRAME,
      lightingModel: 'realtime'
    });
    settings.setMany({ aoQuality: 'medium', reflectionQuality: 'high' });
    expect(frames.at(-1)).toEqual({
      depthPyramid: true,
      lightingModel: 'realtime',
      prePassScale: 0.5,
      velocity: false
    });
    settings.applyToAll('classic');
    expect(frames.at(-1)).toEqual(CLASSIC_FRAME);
    expect(settings.frame()).toEqual(CLASSIC_FRAME);
  });

  test('a refused frame puts the features back and keeps the choice', () => {
    const features: unknown[] = [];
    const settings = createGraphicsSettings({
      target: {
        /** Records the features. */
        setFeatures: (next) => {
          features.push(next);

          return undefined;
        },
        /** Refuses every frame. */
        setFrame: () => new Error('no')
      }
    });

    expect(settings.set('bloomIntensity', 1)).toBeInstanceOf(Error);
    expect(features.at(-1)).toEqual({});
    expect(settings.get('bloomIntensity')).toBe(0);
  });
});
