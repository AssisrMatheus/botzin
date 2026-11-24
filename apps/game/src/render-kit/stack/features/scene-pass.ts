import { mrt, output, pass, velocity } from 'three/tsl';
import {
  BlendMode,
  type Camera,
  MaterialBlending,
  NodeUpdateType,
  type Renderer,
  type Scene,
  type Texture
} from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { emissiveOutputNode } from './emissive/emissive-output.ts';
import { releaseRenderObjectsOf } from './render-objects.ts';

/** The scene pass's attachments besides `output` (frame.md, "Buffers"). */
export type Attachments = {
  readonly emissive: boolean;
  readonly velocity: boolean;
};

/** What the scene pass is built with: the samples, and whether it also writes MRT `emissive` and `velocity`. */
export type ScenePassParams = {
  readonly emissive?: boolean;
  readonly msaaSamples: number;
  readonly velocity?: boolean;
};

/** The extra attachments in MRT order. */
const ATTACHMENT_NAMES = ['emissive', 'velocity'] as const;

/** A key per attachment set: '' for none. */
const keyOf = (set: Attachments) =>
  ATTACHMENT_NAMES.filter((name) => set[name]).join('+');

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
    // One scene draw per pipeline render (T-457). With `RENDER`, three.js draws the pass again for every
    // `renderer.render` whose material reads one of its textures, and an effect that renders its own quads over the pass
    // (bloom's mip chain over `emissive`, depth of field's CoC over the view Z) drew the whole scene again: two draws
    // per frame with bloom on, five with the bokeh depth of field (measured, `work/t-457/`). The pipeline marks the pass
    // fresh before each of its renders (`markFresh`), so a readback's render in the same animation frame still draws
    // the scene anew, and every other render in that pipeline render reuses the drawn targets.
    let fresh = true;
    const drawScene = scenePass.updateBefore.bind(scenePass);

    /** Draws the scene once after each `markFresh`. */
    scenePass.updateBefore = (frame: Parameters<typeof drawScene>[0]) => {
      if (!fresh) return undefined;
      fresh = false;

      return drawScene(frame);
    };
    // The Inspector's Performance tab labels the pass's row with this (`PassNode.js` `updateBefore`, r187; frame.md
    // "Measuring"). A label only: the graph and the frame are the same.
    scenePass.name = 'scene';
    // Selective bloom needs the materials' emissive colour as a second attachment (ADR 0018 Decision 2.2), a temporal
    // resolve or motion blur the screen velocity (frame.md, "Buffers"; T-453). The pass and one MRT node per attachment
    // set are created once and kept: three.js keys its render contexts, and the render objects, bindings and programs
    // under them, by the render target and the MRT node (`Renderer.js` `_renderContexts`; `RenderObjects.js` releases a
    // render object only when its material or geometry is disposed), so a replaced pass would leave a full set of them
    // behind on every preset switch and the baseline of Decision 5 could not hold.
    const mrts = new Map<string, ReturnType<typeof mrt>>();
    // The `emissive` entry (T-463, emissives.md "Emissive pass as built"): a lit material's emissive property, a self-lit
    // material's own colour, fogged by the Modern layer fog's transmittance. One node for every MRT set.
    const emissive = emissiveOutputNode();
    /** The MRT node of one attachment set, made once. */
    const mrtOf = (set: Attachments) => {
      const key = keyOf(set);
      let node = mrts.get(key);

      if (node === undefined) {
        node = mrt({
          output,
          ...(set.emissive ? { emissive } : {}),
          ...(set.velocity ? { velocity } : {})
        });
        // T-463: `emissive` blends with each material's own blending, as `output` does; an MRT entry other than
        // `output` defaults to none (r187 `MRTNode.js:123`), so a translucent self-lit surface overwrote what lay behind.
        if (set.emissive)
          node.setBlendMode('emissive', new BlendMode(MaterialBlending));
        mrts.set(key, node);
      }

      return node;
    };
    let current: Attachments = { emissive: false, velocity: false };
    /** Sets the extra attachments, rebuilding the target's attachments at the frame boundary. */
    // spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
    const setAttachments = (next: Attachments) => {
      if (keyOf(next) === keyOf(current)) return;

      const removed = ATTACHMENT_NAMES.filter(
        (name) => current[name] && !next[name]
      );
      const added = ATTACHMENT_NAMES.filter(
        (name) => next[name] && !current[name]
      );
      const target = scenePass.renderTarget;

      current = next;
      scenePass.setMRT(keyOf(next) === '' ? null : mrtOf(next));

      if (removed.length > 0) {
        // spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
        // WHY (T-374): `Textures.updateRenderTarget` keeps the target's own `textures` array as the list its dispose
        // event destroys, so the event must fire while the attachment is still in it. Spliced out first, the attachment
        // stayed a live screen-sized GPU texture on every Modern to Classic switch.
        target.dispose();
        // `PassNode` keeps its attachments in `_textures` and pushes each onto the target; it has no remove call.
        const held = scenePass as unknown as {
          _textures: Record<string, Texture | undefined>;
        };

        for (const name of removed) {
          const texture = held._textures[name];

          if (texture !== undefined) {
            target.textures.splice(target.textures.indexOf(texture), 1);
            Reflect.deleteProperty(held._textures, name);
            texture.dispose();
          }
        }
      }

      for (const name of added) scenePass.getTexture(name);
      // The target's GPU attachments are rebuilt for the new count; the additive pass listens for this event.
      if (added.length > 0) target.dispose();
    };
    /** Turns the emissive attachment on or off (bloom). */
    const setEmissive = (on: boolean) => {
      setAttachments({ ...current, emissive: on });
    };
    let samples = params.msaaSamples;
    /**
     * Sets the MSAA sample count in place (T-456: the temporal family draws without MSAA, temporal-aa.md "Modes"). The
     * pass keeps its MRT nodes; its target's attachments are rebuilt at the next draw (r187 `Textures.js`
     * `updateRenderTarget` compares the sample count; `PassNode.js:841` reads `options.samples` in `setup`).
     */
    // spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
    const setSamples = (next: number) => {
      if (next === samples) return;

      samples = next;
      (scenePass.options as { samples?: number }).samples = next;
      scenePass.renderTarget.samples = next;
      // The additive pass listens for this event and rebuilds its own attachments.
      scenePass.renderTarget.dispose();
    };
    /** Turns the velocity attachment on or off (a temporal resolve or motion blur; T-453). */
    const setVelocity = (on: boolean) => {
      setAttachments({ ...current, velocity: on });
    };
    /**
     * Releases the render objects three built for the attachment sets this pass no longer draws with
     * (`render-objects.ts`). Called after a frame with the current set has drawn.
     */
    const releaseVariants = (renderer: Renderer) => {
      const live = keyOf(current) === '' ? undefined : mrtOf(current);
      const stale = new Set<unknown>();

      for (const node of mrts.values()) if (node !== live) stale.add(node);

      return releaseRenderObjectsOf(renderer, stale);
    };
    setAttachments({
      emissive: params.emissive === true,
      velocity: params.velocity === true
    });
    let disposed = false;
    const feature = {
      /** The extra attachments now. */
      attachments: (): Attachments => current,
      /** Reports the samples owned by this pass. */
      describe: () =>
        keyOf(current) === ''
          ? { samples }
          : {
              mrt: [
                'output',
                ...ATTACHMENT_NAMES.filter((name) => current[name])
              ],
              samples
            },
      /** Releases the target owned by this feature. */
      dispose: () => {
        if (!disposed) scenePass.dispose();
        disposed = true;
      },
      /** Lets the next render draw the scene (once); the pipeline calls it before each of its renders. */
      markFresh: () => {
        fresh = true;
      },
      /** The pass owns one render target until it is disposed. */
      ownedResources: () => (disposed ? 0 : 1),
      /** Releases the render objects of the attachment sets no longer drawn (`releaseVariants`). */
      releaseEmissiveVariants: releaseVariants,
      releaseVariants,
      scenePass,
      setAttachments,
      setEmissive,
      setSamples,
      setVelocity,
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
        next.msaaSamples === samples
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
