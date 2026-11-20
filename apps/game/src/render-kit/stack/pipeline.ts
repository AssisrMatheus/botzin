// The match's one render pipeline (ADR 0015): the scene is drawn by a `pass` into a linear half-float target, ordered
// stages may transform it, and an explicit `renderOutput` stage does the tone mapping and the encode. No effect is
// enabled yet; each future effect (volumetrics, god rays, bloom, an anti-aliasing pass) is one stage in its slot and
// edits no other stage. Nothing outside this file calls `renderer.render(scene, camera)` for the match frame.
import { context as contextNode, type pass, renderOutput } from 'three/tsl';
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

import type { BloomParams } from './features/bloom.ts';
import type { LightingContribution } from './lighting-contributions.ts';
import type { SceneLighting } from './scene-lighting.ts';

import { createAdditivePass } from './features/additive-pass.ts';
import { FEATURES } from './features/registry.ts';
import { createLightingContributions } from './lighting-contributions.ts';
import { createOverlayLayers } from './overlay-layers.ts';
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
export const createPipeline = ({
  camera,
  lighting,
  preset,
  renderer,
  scene
}: {
  readonly camera: Camera;
  readonly lighting: SceneLighting;
  readonly preset: {
    readonly features: { readonly bloom?: BloomParams };
    readonly output: { readonly toneMapping: 'none' };
    readonly render: { readonly msaaSamples: number };
  };
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
}) => {
  // The scene pass and the additive pass that borrows its depth are one unit: a feature that needs MRT `emissive`
  // replaces the unit (ADR 0018 Decision 5), and the replaced one is disposed after a frame has drawn the new graph.
  let additiveActive = false;
  /** Builds the scene pass (with MRT `emissive` when asked) and the additive pass over it. */
  const buildScene = (emissive: boolean) => {
    const feature = FEATURES.scene.create(
      { camera, scene },
      { ...preset.render, emissive }
    );
    const additive = createAdditivePass({
      camera,
      samples: preset.render.msaaSamples,
      scene,
      scenePass: feature.scenePass
    });

    additive.setActive(additiveActive);

    return { additive, feature };
  };
  const chain = buildScene(false);
  let bloom: ReturnType<typeof FEATURES.bloom.create> | undefined;
  /** Instances replaced by a switch, freed once the next frame has drawn. */
  let retired: { readonly dispose: () => void }[] = [];
  // Off until the effects move their additive layers in (`scenes/match/singlecannon-effects.ts`), so a match without them pays nothing.
  let exactAdditive = false;

  const context: StageContext = {
    camera,
    lighting,
    /** The pass of the current scene unit, which a feature switch may replace. */
    get scenePass() {
      return chain.feature.scenePass;
    }
  };
  const outputFeature = FEATURES.output.create(
    (color, toneMapping, colorSpace) =>
      renderOutput(color, toneMapping, colorSpace),
    preset.output
  );
  const output = outputFeature.output;
  // The scene's overlay layers, composited over the encoded frame in the output pass (T-374): a hidden layer costs a
  // select of a 1x1 texture, and every scene has the same graph, so two scenes with one preset still draw alike.
  const overlays = createOverlayLayers();
  const stages = createStageList<Node, StageContext>();
  // The `lighting` seam (ADR 0050 Decision 4): features that feed the scene pass's materials. Empty in Classic, so the
  // pass keeps `contextNode = null` and draws exactly as before.
  const contributions = createLightingContributions();
  const pipeline = new RenderPipeline(renderer);

  // The output stage is explicit: `outputColorTransform = false` leaves the tone mapping and the encode to the
  // `output` stage, so a stage in the `display` slot sees display-referred values.
  pipeline.outputColorTransform = false;
  stages.add({
    ...chain.feature.stage,
    /** The scene pass, with the additive particles composited onto it while the exact accumulation is on. */
    build: () => {
      const color = chain.feature.stage.build();

      return exactAdditive ? chain.additive.composite(color) : color;
    }
  });
  stages.add({
    ...outputFeature.stage,
    /** The encode, then the overlay layers over the encoded frame (premultiplied, display values). */
    build: (color: Node) => overlays.composite(outputFeature.stage.build(color))
  });

  /** Rebuilds the output node from the enabled stages and tells the pipeline to compile it again. */
  const rebuild = () => {
    pipeline.outputNode = stages.compose(chain.feature.scenePass, context);
    pipeline.needsUpdate = true;
  };

  /** Puts the merged contributions on the scene pass (or none), and asks it to rebuild its merged context. */
  const applyLighting = () => {
    const merged = contributions.merge();
    const scenePass = chain.feature.scenePass;

    scenePass.contextNode =
      merged === undefined ? null : contextNode(merged);
    // `PassNode._getContextNode` keys its cache on the pass's version (r187 `PassNode.js:973`).
    scenePass.needsUpdate = true;
  };

  rebuild();

  return {
    /**
     * Adds a `lighting` contribution to the scene pass's context, in its slot's order, and rebuilds the graph; a
     * duplicate id or a clashing context key is an error and changes nothing.
     */
    // spec: docs/modern-rendering/frame.md#how-features-plug-in
    addLighting: (contribution: LightingContribution) => {
      const failure = contributions.add(contribution);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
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
      features: {
        bloom:
          bloom === undefined
            ? { enabled: false }
            : { enabled: true, ...bloom.describe() }
      },
      fog: scene.fogNode?.isNode === true,
      lighting: lighting.describe(),
      mrt: Object.keys(chain.feature.scenePass.getMRT()?.outputNodes ?? {}),
      output: {
        bufferType: typeName(renderer.getOutputBufferType()),
        colorSpace: output.colorSpace,
        exposure: renderer.toneMappingExposure,
        toneMapping: TONE_MAPPING_NAMES[output.toneMapping]
      },
      sceneTarget: {
        colorSpace: chain.feature.scenePass.renderTarget.texture.colorSpace,
        depth: chain.feature.scenePass.renderTarget.depthTexture !== null,
        samples: chain.feature.scenePass.renderTarget.samples,
        type: typeName(chain.feature.scenePass.renderTarget.texture.type)
      },
      slots: [...STAGE_SLOTS],
      stages: stages.list(),
      // Only listed once something contributes, so the Classic description is unchanged (ADR 0050 Decision 4).
      ...(contributions.list().length > 0
        ? { lightingContributions: contributions.list() }
        : {})
    }),
    /** Frees the pass target, the pipeline quad and the stage nodes. */
    dispose: () => {
      pipeline.dispose();
      for (const old of retired) old.dispose();
      retired = [];
      bloom?.dispose();
      chain.additive.dispose();
      chain.feature.dispose();
      outputFeature.dispose();
      overlays.dispose();
    },
    /** Draws the frame: the scene pass, the enabled stages, the output transform. Into the current render target. */
    /** The overlay layers the output stage composites (`overlay-layers.ts`). */
    overlays,
    /** Live resources each feature instance owns, by feature id (ADR 0018 Decision 5, `resources().features`). */
    ownedResources: () => ({
      bloom: bloom?.ownedResources() ?? 0,
      output: outputFeature.ownedResources(),
      scene: chain.feature.ownedResources()
    }),
    /** Drops a `lighting` contribution and rebuilds the graph; an unknown id is an error. */
    removeLighting: (id: string) => {
      const failure = contributions.remove(id);

      if (failure === undefined) {
        applyLighting();
        rebuild();
      }

      return failure;
    },
    /** Drops an optional stage and rebuilds the output node; a required stage or an unknown id is an error. */
    removeStage: (id: string) => {
      const failure = stages.remove(id);

      if (failure === undefined) {
        rebuild();
      }

      return failure;
    },
    /** Renders the frame through the stages (the overlay layers included). */
    render: () => {
      pipeline.render();
      // The replaced instances are freed only after a frame drew the new graph (ADR 0018 Decision 5).
      if (retired.length > 0) {
        for (const old of retired) old.dispose();
        retired = [];
      }
    },
    /** Whether any additive particle is alive this frame; the accumulation pass is skipped while none is (ADR 0022). */
    setAdditiveActive: (alive: boolean) => {
      additiveActive = alive;
      chain.additive.setActive(alive);
    },
    /** Turns the additive particles' exact accumulation on or off (ADR 0022) and rebuilds the graph. */
    setExactAdditive: (enabled: boolean) => {
      if (enabled !== exactAdditive) {
        exactAdditive = enabled;
        rebuild();
      }
    },
    /**
     * Applies a preset's features at a frame boundary (ADR 0018 Decision 1.4). Bloom on builds a scene pass with MRT
     * `emissive`, the bloom stage over it and swaps the graph; bloom off removes the stage and puts back a plain scene
     * pass. The replaced instances are disposed after the next frame. A value change only writes the live values.
     */
    setFeatures: (features: { readonly bloom?: BloomParams }) => {
      if (features.bloom !== undefined && bloom !== undefined) {
        return bloom.update(features.bloom);
      }

      if (features.bloom === undefined && bloom === undefined) {
        return undefined;
      }

      const previousBloom = bloom;

      if (features.bloom === undefined) {
        const failure = stages.remove('bloom');

        if (failure !== undefined) {
          return failure;
        }

        bloom = undefined;
        // The graph no longer reads the emissive attachment: drop it before the next draw.
        chain.feature.setEmissive(false);
        // The render objects three built for the MRT context go once a Classic frame has drawn (ADR 0018 Decision 5).
        retired.push({
          /** Frees the render objects of the MRT `emissive` context. */
          dispose: () => {
            chain.feature.releaseEmissiveVariants(renderer);
          }
        });
      } else {
        chain.feature.setEmissive(true);
        bloom = FEATURES.bloom.create(
          { scenePass: chain.feature.scenePass },
          features.bloom
        );
        const failure = stages.add(bloom.stage);

        if (failure !== undefined) {
          bloom.dispose();
          bloom = previousBloom;
          chain.feature.setEmissive(previousBloom !== undefined);

          return failure;
        }
      }

      if (previousBloom !== undefined) retired.push(previousBloom);
      rebuild();

      return undefined;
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
    },
    /**
     * Debug look development only (`features/tone-grade.ts`): runs a transform on the linear colour inside the
     * `output` stage, before the encode, or removes it, and rebuilds the graph. ADR 0015 Decision 4 keeps the shipped
     * output at identity; this is how a tone curve is tried before its ADR.
     */
    setTone: (transform: ((color: Node) => Node) | undefined) => {
      if (transform !== output.transform) {
        output.transform = transform;
        rebuild();
      }
    }
  };
};

/** The match pipeline: the success value of {@link createPipeline}. */
export type Pipeline = ReturnType<typeof createPipeline>;
