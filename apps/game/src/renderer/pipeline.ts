// The match's one render pipeline (ADR 0015): the scene is drawn by a `pass` into a linear half-float target, ordered
// stages may transform it, and an explicit `renderOutput` stage does the tone mapping and the encode. No effect is
// enabled yet; each future effect (volumetrics, god rays, bloom, an anti-aliasing pass) is one stage in its slot and
// edits no other stage. Nothing outside this file calls `renderer.render(scene, camera)` for the match frame.
import { type pass, renderOutput } from 'three/tsl';
import {
  type Camera,
  type ColorSpace,
  HalfFloatType,
  type Node,
  RenderPipeline,
  type Scene,
  type ToneMapping,
  UnsignedByteType,
  type WebGPURenderer
} from 'three/webgpu';

import type { SceneLighting } from './scene-lighting.ts';

import { createAdditivePass } from '../effects/additive-pass.ts';
import { FEATURES } from './features/index.ts';
import { createStageList, type Stage, STAGE_SLOTS } from './pipeline-stages.ts';

/** A stage over TSL colour nodes. */
export type PipelineStage = Stage<Node, StageContext>;

/** What every stage may read: the scene pass (colour, depth, view Z), the camera and the lighting. */
export type StageContext = {
  readonly camera: Camera;
  readonly lighting: SceneLighting;
  readonly scenePass: ReturnType<typeof pass>;
};

/** Names a texture data type for `describe()`. */
const typeName = (type: number) =>
  type === HalfFloatType
    ? 'HalfFloatType'
    : type === UnsignedByteType
      ? 'UnsignedByteType'
      : String(type);

/** The tone mapping constant by name, for `describe()`. */
const TONE_MAPPING_NAMES = [
  'NoToneMapping',
  'LinearToneMapping',
  'ReinhardToneMapping',
  'CineonToneMapping',
  'ACESFilmicToneMapping',
  'CustomToneMapping',
  'AgXToneMapping',
  'NeutralToneMapping'
] as const;

/** Creates the match pipeline over the renderer, the scene and the camera. */
export const createMatchPipeline = ({
  camera,
  lighting,
  preset,
  renderer,
  scene
}: {
  readonly camera: Camera;
  readonly lighting: SceneLighting;
  readonly preset: {
    readonly output: { readonly toneMapping: 'none' };
    readonly render: { readonly msaaSamples: number };
  };
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
}) => {
  const sceneFeature = FEATURES.scene.create({ camera, scene }, preset.render);
  const scenePass = sceneFeature.scenePass;
  // The additive particles' exact 8-bit accumulation (ADR 0022): composited onto the scene stage's colour while on.
  const additive = createAdditivePass({
    camera,
    samples: preset.render.msaaSamples,
    scene,
    scenePass
  });
  // Off until the effects move their additive layers in (`singlecannon-effects.ts`), so a match without them pays nothing.
  let exactAdditive = false;

  const context: StageContext = { camera, lighting, scenePass };
  const outputFeature = FEATURES.output.create(
    (color, toneMapping, colorSpace) =>
      renderOutput(color, toneMapping, colorSpace),
    preset.output
  );
  const output = outputFeature.output;
  const stages = createStageList<Node, StageContext>();
  const pipeline = new RenderPipeline(renderer);

  // The output stage is explicit: `outputColorTransform = false` leaves the tone mapping and the encode to the
  // `output` stage, so a stage in the `display` slot sees display-referred values.
  pipeline.outputColorTransform = false;
  stages.add({
    ...sceneFeature.stage,
    /** The scene pass, with the additive particles composited onto it while the exact accumulation is on. */
    build: () => {
      const color = sceneFeature.stage.build();

      return exactAdditive ? additive.composite(color) : color;
    }
  });
  stages.add(outputFeature.stage);

  /** Rebuilds the output node from the enabled stages and tells the pipeline to compile it again. */
  const rebuild = () => {
    pipeline.outputNode = stages.compose(scenePass, context);
    pipeline.needsUpdate = true;
  };

  rebuild();

  return {
    /** Adds a stage in its slot (disabled stages are left out of the graph); a duplicate id is an error. */
    addStage: (stage: PipelineStage) => {
      const failure = stages.add(stage);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    },
    /** What a test reads: the stages and slots, the scene target, the output settings, the fog and the lighting. */
    describe: () => ({
      fog: scene.fogNode?.isNode === true,
      lighting: lighting.describe(),
      output: {
        bufferType: typeName(renderer.getOutputBufferType()),
        colorSpace: output.colorSpace,
        exposure: renderer.toneMappingExposure,
        toneMapping: TONE_MAPPING_NAMES[output.toneMapping]
      },
      sceneTarget: {
        colorSpace: scenePass.renderTarget.texture.colorSpace,
        depth: scenePass.renderTarget.depthTexture !== null,
        samples: scenePass.renderTarget.samples,
        type: typeName(scenePass.renderTarget.texture.type)
      },
      slots: [...STAGE_SLOTS],
      stages: stages.list()
    }),
    /** Frees the pass target, the pipeline quad and the stage nodes. */
    dispose: () => {
      pipeline.dispose();
      additive.dispose();
      sceneFeature.dispose();
      outputFeature.dispose();
    },
    /** Draws the frame: the scene pass, the enabled stages, the output transform. Into the current render target. */
    render: () => {
      pipeline.render();
    },
    /** Whether any additive particle is alive this frame; the accumulation pass is skipped while none is (ADR 0022). */
    setAdditiveActive: additive.setActive,
    /** Turns the additive particles' exact accumulation on or off (ADR 0022) and rebuilds the graph. */
    setExactAdditive: (enabled: boolean) => {
      if (enabled !== exactAdditive) {
        exactAdditive = enabled;
        rebuild();
      }
    },
    /**
     * Dev inspector only: changes the `output` stage's tone mapping and output colour space, and rebuilds the graph.
     * ADR 0015 fixes the shipped values (identity, sRGB); this is how a look change is tried before its own ADR.
     */
    setOutput: (settings: {
      readonly colorSpace: ColorSpace;
      readonly toneMapping: ToneMapping;
    }) => {
      output.colorSpace = settings.colorSpace;
      output.toneMapping = settings.toneMapping;
      rebuild();
    },
    /** Turns a stage on or off and rebuilds the output node; an unknown or required stage is an error. */
    setStage: (id: string, enabled: boolean) => {
      const failure = stages.setEnabled(id, enabled);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    }
  };
};

/** The match pipeline: the success value of {@link createMatchPipeline}. */
export type MatchPipeline = ReturnType<typeof createMatchPipeline>;
