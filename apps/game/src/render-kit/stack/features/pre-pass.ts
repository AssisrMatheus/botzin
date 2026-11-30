// The depth and normal pre-pass (frame.md, "The pre-pass"; T-453): one more traversal of the scene with every object's
// own material, opaque list only, no MSAA, at the scale of its largest consumer (the resolver's `prePass.scale`). It
// writes the view-space normal as its colour and depth as its depth texture, which AO, contact shadows, the light buffer
// and the reflections read. It renders only while a node in the frame's graph reads one of its textures (three.js runs a
// pass node from the graph that holds it), and exists only while a resolved setting consumes it.
// spec: docs/modern-rendering/frame.md#the-pre-pass
import type { Camera, Renderer, Scene } from 'three/webgpu';

import { mrt, normalView, pass, positionViewDirection, vec4 } from 'three/tsl';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { reflectiveMarker } from '../material-reflection.ts';
import { releaseRenderObjectsOf } from './render-objects.ts';

/** What the pre-pass is built with. */
export type PrePassParams = {
  /** The resolution scale against the render size, in (0, 1]. */
  readonly scale: number;
};

/** The pre-pass feature: it owns its pass, its target and the render objects of its context. */
// spec: docs/modern-rendering/frame.md#the-pre-pass
export const prePassFeature = {
  apply: 'rebuild',
  /** Creates the pass; it draws nothing until a reader of its textures is in the graph. */
  create: (
    { camera, scene }: { readonly camera: Camera; readonly scene: Scene },
    params: PrePassParams
  ) => {
    let scale = params.scale;
    const prePass = pass(scene, camera, { samples: 0 });
    // MRT `output` is the view normal: the wiring the AO node documents (r187 `GTAONode.js` header). A normal facing
    // away from the viewer is mirrored across the view plane (its toward-camera component made positive, the lateral
    // part kept), so shared-vertex crossed cards (`tree.glb` `copa-Detail-0` has opposing corner normals) never feed
    // GTAO a hemisphere into the surface (T-517 Part F: swamp tree black patch), and a smooth silhouette's slightly
    // away-facing normal only tips back to the view plane instead of turning round. Its alpha marks the opaque pixels
    // the `ultra` reflection march marches (T-459, `material-reflection.ts`; 0 everywhere else).
    const away = normalView.dot(positionViewDirection).min(0);
    const facingNormal = normalView
      .sub(positionViewDirection.mul(away.mul(2)))
      .normalize();
    const normals = mrt({ output: vec4(facingNormal, reflectiveMarker) });

    prePass.name = 'pre-pass';
    // The opaque list only (r187 `PassNode.js:305` `transparent`, applied at `:922`).
    prePass.transparent = false;
    prePass.setMRT(normals);
    prePass.setResolutionScale(scale);

    // One pre-pass draw per pipeline frame (T-463): it is read by several top-level draws before the pipeline renders
    // (the light buffer, the reflection march, the screen-space bounce, the contact shadows) and by the frame's graph;
    // three.js runs a `RENDER` pass once per `renderer.render` that reads it, so each would draw it again. The pipeline
    // marks it fresh once a frame (`markFresh`), as the scene pass (`scene-pass.ts`).
    let fresh = true;
    const drawPrePass = prePass.updateBefore.bind(prePass);

    /** Draws the pre-pass once after each `markFresh`. */
    prePass.updateBefore = (frame: Parameters<typeof drawPrePass>[0]) => {
      if (!fresh) return undefined;
      fresh = false;

      return drawPrePass(frame);
    };

    const depth = prePass.getTextureNode('depth');
    const normal = prePass.getTextureNode('output');
    let disposed = false;
    const feature = {
      /** The scale and what the pass writes. */
      describe: () => ({ mrt: ['output:normalView'], samples: 0, scale }),
      /** Frees the target. */
      dispose: () => {
        if (!disposed) prePass.dispose();
        disposed = true;
      },
      /**
       * Draws the pre-pass now if it is fresh, at the top level: the pipeline calls it before any pass, so no reader
       * (the liquids' refraction, a contact or reflection march) ever draws it nested in the scene pass (T-463).
       */
      // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
      drawNow: (renderer: Renderer) => {
        prePass.updateBefore({ renderer } as unknown as Parameters<
          typeof drawPrePass
        >[0]);
      },
      /** The frame inputs it provides: depth and view normal (frame.md, "Buffers"). */
      inputs: { depth, normal },
      /** Lets the next reader draw the pre-pass (once); the pipeline calls it once a frame. */
      // spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
      markFresh: () => {
        fresh = true;
      },
      /** The pass owns one render target until it is disposed. */
      ownedResources: () => (disposed ? 0 : 1),
      prePass,
      /**
       * Releases the render objects three built for the pre-pass context (`render-objects.ts`); called after the pass is
       * out of the graph and a frame has drawn.
       */
      releaseVariants: (renderer: Renderer) =>
        releaseRenderObjectsOf(renderer, new Set([normals])),
      /** A new scale resizes the target at the next draw (`PassNode.setResolutionScale`); nothing else changes. */
      update: (next: PrePassParams) => {
        if (!(next.scale > 0 && next.scale <= 1)) {
          return new Error(
            `pre-pass scale ${String(next.scale)} is not in (0, 1]`
          );
        }

        scale = next.scale;
        prePass.setResolutionScale(scale);

        return undefined;
      }
    };

    return feature satisfies FeatureInstance<PrePassParams>;
  },
  id: 'pre-pass',
  seam: 'scene-pass'
} satisfies GraphicsFeature<
  { readonly camera: Camera; readonly scene: Scene },
  PrePassParams,
  FeatureInstance<PrePassParams>
>;
