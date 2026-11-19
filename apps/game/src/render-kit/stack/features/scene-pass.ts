import { emissive, mrt, output, pass } from 'three/tsl';
import {
  type Camera,
  NodeUpdateType,
  type Renderer,
  type Scene,
  type Texture
} from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

/** What the scene pass is built with: the samples, and whether it also writes MRT `emissive`. */
export type ScenePassParams = {
  readonly emissive?: boolean;
  readonly msaaSamples: number;
};

/** The scene feature owns its render target and the required scene stage. */
export const scenePassFeature = {
  apply: 'rebuild',
  /** Creates the unchanged half-float scene pass. */
  create: (
    { camera, scene }: { readonly camera: Camera; readonly scene: Scene },
    params: ScenePassParams
  ) => {
    // Classic uses the same four samples as the renderer used before the preset.
    const scenePass = pass(scene, camera, { samples: params.msaaSamples });
    scenePass.updateBeforeType = NodeUpdateType.RENDER;
    // Selective bloom needs the materials' emissive colour as a second attachment (ADR 0018 Decision 2.2). The pass and
    // its MRT node are created once and kept: three.js keys its render contexts, and the render objects, bindings and
    // programs under them, by the render target and the MRT node (`Renderer.js` `_renderContexts`; `RenderObjects.js`
    // releases a render object only when its material or geometry is disposed), so a replaced pass would leave a full
    // set of them behind on every preset switch and the baseline of Decision 5 could not hold.
    const emissiveMrt = mrt({ emissive, output });
    let emissiveOn = false;
    /** Turns the second attachment on or off, rebuilding the target's attachments at the frame boundary. */
    const setEmissive = (on: boolean) => {
      if (on === emissiveOn) return;
      emissiveOn = on;
      const target = scenePass.renderTarget;
      if (on) {
        scenePass.setMRT(emissiveMrt);
        scenePass.getTexture('emissive');
      } else {
        scenePass.setMRT(null);
        // spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
        // WHY (T-374): `Textures.updateRenderTarget` keeps the target's own `textures` array as the list its dispose
        // event destroys, so the event must fire while `emissive` is still in it. Spliced out first, the attachment
        // stayed a live screen-sized GPU texture on every Modern to Classic switch.
        target.dispose();
        // `PassNode` keeps its attachments in `_textures` and pushes each onto the target; it has no remove call.
        const held = scenePass as unknown as {
          _textures: Record<string, Texture | undefined>;
        };
        const texture = held._textures.emissive;
        if (texture !== undefined) {
          target.textures.splice(target.textures.indexOf(texture), 1);
          delete held._textures.emissive;
          texture.dispose();
        }
      }
      // The target's GPU attachments are rebuilt for the new count; the additive pass listens for this event.
      if (on) target.dispose();
    };
    /**
     * Releases the render objects, bindings and programs three built for the MRT `emissive` context, and only those (ADR
     * 0018 Decision 5: nothing Modern stays cached). The MRT pass draws in its own render context (`RenderContexts.js`
     * `get`: the key holds the attachment count and `mrt.id`), r186 keys a render object by object, material, render
     * context and lights (`RenderObjects.js` `get`, `_chainKeys`), and frees one only on its object's, material's or
     * geometry's `dispose` event (`RenderObject.js:358-360`). Firing those would also drop the Classic render objects
     * the match warm-up built (T-158), so this disposes the render objects whose context carries this pass's MRT node
     * (`RenderObject.js:148` `context`, `RenderContexts.js` `renderState.mrt`). `RenderObject.dispose()` runs the
     * owner's `onDispose` (`RenderObjects.js` `createRenderObject`: pipelines, bindings, nodes, chain map), which drops
     * each program whose `usedTimes` reaches 0 (`Pipelines.js` `delete`). r186 has no public call for this; the e2e
     * check `e2e/presets.ts` (2) fails if a three upgrade moves these fields. Called after a Classic frame has drawn.
     */
    const releaseEmissiveVariants = (renderer: Renderer) => {
      if (emissiveOn) return;
      const held = renderer as unknown as {
        _objects: null | {
          _renderObjects: Set<{
            readonly context: { readonly mrt: unknown };
            dispose: () => void;
          }>;
        };
      };
      const objects = held._objects?._renderObjects;
      if (objects === undefined) return;
      // Collected first: `dispose()` removes each one from the set.
      const stale = [...objects].filter(
        (renderObject) => renderObject.context.mrt === emissiveMrt
      );
      for (const renderObject of stale) renderObject.dispose();
    };
    if (params.emissive === true) setEmissive(true);
    let disposed = false;
    const feature = {
      /** Reports the samples owned by this pass. */
      describe: () =>
        emissiveOn
          ? { mrt: ['output', 'emissive'], samples: params.msaaSamples }
          : { samples: params.msaaSamples },
      /** Releases the target owned by this feature. */
      dispose: () => {
        if (!disposed) scenePass.dispose();
        disposed = true;
      },
      /** The pass owns one render target until it is disposed. */
      ownedResources: () => (disposed ? 0 : 1),
      releaseEmissiveVariants,
      scenePass,
      setEmissive,
      stage: {
        /** The scene stage starts the chain with its owned pass. */
        build: () => scenePass,
        enabled: true,
        id: 'scene',
        required: true,
        slot: 'scene' as const
      },
      /** A sample change requires replacing this pass at a frame boundary. */
      update: (next: ScenePassParams) =>
        next.msaaSamples === params.msaaSamples
          ? undefined
          : new Error('scene pass requires rebuild')
    };
    return feature satisfies FeatureInstance<ScenePassParams>;
  },
  id: 'scene',
  seam: 'scene-pass'
} satisfies GraphicsFeature<
  { readonly camera: Camera; readonly scene: Scene },
  ScenePassParams,
  FeatureInstance<ScenePassParams>
>;
