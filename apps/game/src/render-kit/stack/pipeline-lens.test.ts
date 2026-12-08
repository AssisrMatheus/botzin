// T-457: the output transform and the lens stages in the pipeline, without a GPU. All-classic builds nothing and leaves
// the Classic description and resources as they were; a full mix puts depth of field and motion blur after the resolve
// and the lens last in `display`, the Modern curve in `output`; a technique change replaces its stage; classic puts the
// Classic description back, three times over (ADR 0018 Decision 5, without the GPU half); motion blur needs velocity.
// spec: docs/modern-rendering/lens-effects.md#oracle
import { classic } from '@botzin/graphics-presets/preset';
import { describe, expect, test } from 'bun:test';
import { pass, vec4 } from 'three/tsl';
import {
  HalfFloatType,
  PerspectiveCamera,
  Scene,
  type WebGPURenderer
} from 'three/webgpu';

import { WORLD_1_SUN } from '../world/world-environment.ts';
import {
  createDofStage,
  createLensStage,
  DOF_TARGETS
} from './features/lens.ts';
import { CLASSIC_FRAME } from './frame-setup.ts';
import { CLASSIC_LENS, type LensSetup } from './lens-setup.ts';
import { createPipeline } from './pipeline.ts';
import { createSceneLighting } from './scene-lighting.ts';

/** Every lens piece on, at the ultra depth of field. */
const FULL: LensSetup = {
  aberration: true,
  distortion: true,
  dof: { kind: 'bokeh', scale: 1 },
  motionBlur: 0.5,
  output: 'modern'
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

/** The pipeline over an empty scene with the Classic lights. */
const stage = () => {
  const renderer = fakeRenderer();
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 500);
  const lighting = createSceneLighting(renderer, WORLD_1_SUN);
  const pipeline = createPipeline({
    camera,
    lighting,
    preset: classic,
    renderer,
    scene
  });

  return { camera, lighting, pipeline };
};

/** The ids of the stages in run order. */
const ids = (pipeline: ReturnType<typeof stage>['pipeline']) =>
  pipeline.describe().stages.map((entry) => entry.id);

describe('the output and lens stages in the pipeline', () => {
  test('all-classic builds nothing: the description and the resources stay as they were', () => {
    const { lighting, pipeline } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();

    expect(pipeline.setLens(CLASSIC_LENS)).toBeUndefined();
    expect(pipeline.describe()).toEqual(before);
    expect(pipeline.ownedResources()).toEqual(resources);
    expect('lens' in before).toBe(false);
    expect(before.output.toneMapping).toBe('NoToneMapping');
    pipeline.dispose();
    lighting.dispose();
  });

  test('motion blur without the velocity input is refused and changes nothing', () => {
    const { lighting, pipeline } = stage();
    const before = pipeline.describe();

    expect(
      pipeline.setLens({ ...CLASSIC_LENS, motionBlur: 0.5 })
    ).toBeInstanceOf(Error);
    expect(pipeline.describe()).toEqual(before);
    pipeline.dispose();
    lighting.dispose();
  });

  test('a full mix orders the stages; classic puts the Classic description back, three times', () => {
    const { lighting, pipeline } = stage();
    const before = pipeline.describe();
    const resources = pipeline.ownedResources();
    const velocityFrame = { ...CLASSIC_FRAME, velocity: true };

    for (let cycle = 0; cycle < 3; cycle += 1) {
      expect(pipeline.setFrame(velocityFrame)).toBeUndefined();
      expect(pipeline.setLens(FULL)).toBeUndefined();
      expect(ids(pipeline)).toEqual([
        'scene',
        'dof',
        'motion-blur',
        'output',
        'grade',
        'lens'
      ]);
      expect(pipeline.describe().lens).toEqual(FULL);
      // The Classic encode keeps its identity operator; the curve runs before it (ADR 0051).
      expect(pipeline.describe().output.toneMapping).toBe('NoToneMapping');
      // Depth of field reads the scene pass's own texture (no copy); motion blur and the lens copy their input.
      expect(pipeline.ownedResources()).toMatchObject({
        dof: DOF_TARGETS.bokeh,
        grade: 1,
        lens: 1,
        'motion-blur': 1
      });

      // A technique change replaces the stage; a live value keeps it.
      expect(
        pipeline.setLens({ ...FULL, dof: { kind: 'gaussian', scale: 0.5 } })
      ).toBeUndefined();
      expect(pipeline.ownedResources()).toMatchObject({
        dof: DOF_TARGETS.gaussian
      });
      expect(
        pipeline.setLens({
          ...FULL,
          dof: { kind: 'gaussian', scale: 0.5 },
          motionBlur: 1
        })
      ).toBeUndefined();
      expect(ids(pipeline)).toEqual([
        'scene',
        'dof',
        'motion-blur',
        'output',
        'grade',
        'lens'
      ]);

      expect(pipeline.setLens(CLASSIC_LENS)).toBeUndefined();
      expect(pipeline.setFrame(CLASSIC_FRAME)).toBeUndefined();
      expect(pipeline.describe()).toEqual(before);
      expect(pipeline.ownedResources()).toEqual(resources);
    }

    pipeline.dispose();
    lighting.dispose();
  });

  test('the lens alone is one display stage after any other display stage', () => {
    const { lighting, pipeline } = stage();

    pipeline.addStage({
      /** A stand-in spatial AA: the colour unchanged. */
      build: (color) => color,
      enabled: true,
      id: 'fxaa',
      slot: 'display'
    });
    expect(
      pipeline.setLens({ ...CLASSIC_LENS, aberration: true })
    ).toBeUndefined();
    expect(ids(pipeline)).toEqual(['scene', 'output', 'fxaa', 'lens']);
    // Turning distortion on as well is a live change: the same stage.
    expect(
      pipeline.setLens({ ...CLASSIC_LENS, aberration: true, distortion: true })
    ).toBeUndefined();
    expect(ids(pipeline)).toEqual(['scene', 'output', 'fxaa', 'lens']);
    expect(pipeline.setLens(CLASSIC_LENS)).toBeUndefined();
    expect(ids(pipeline)).toEqual(['scene', 'output', 'fxaa']);
    pipeline.dispose();
    lighting.dispose();
  });
});

describe('the lens stages own and free their targets', () => {
  test('each stage frees what it built, three times; a pass texture is never owned', () => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 500);
    const scenePass = pass(scene, camera);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      for (const kind of ['gaussian', 'bokeh'] as const) {
        const dof = createDofStage(
          {
            camera,
            /** The pass's view Z. */
            viewZ: () => scenePass.getViewZNode()
          },
          { kind, scale: kind === 'bokeh' ? 1 : 0.5 }
        );

        expect(dof.ownedResources()).toBe(0);
        dof.build(scenePass.getTextureNode());
        expect(dof.ownedResources()).toBe(DOF_TARGETS[kind]);
        // A rebuild over the same input keeps the nodes; a new input frees them and builds again with a copy.
        dof.build(scenePass.getTextureNode());
        expect(dof.ownedResources()).toBe(DOF_TARGETS[kind]);
        dof.build(vec4(scenePass.getTextureNode().rgb, 1));
        expect(dof.ownedResources()).toBe(DOF_TARGETS[kind] + 1);
        dof.dispose();
        expect(dof.ownedResources()).toBe(0);
      }

      const lens = createLensStage(
        { aberration: true, distortion: false },
        { value: 16 / 9 }
      );

      lens.build(vec4(scenePass.getTextureNode().rgb, 1));
      expect(lens.ownedResources()).toBe(1);
      lens.dispose();
      expect(lens.ownedResources()).toBe(0);
    }

    scenePass.dispose();
  });
});
