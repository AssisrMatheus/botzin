import type { Renderer } from 'three/webgpu';

/**
 * Releases the render objects, bindings and programs three.js built for one MRT context, and only those (ADR 0018
 * Decision 5: nothing Modern stays cached). A pass with its own MRT node draws in its own render context
 * (`RenderContexts.js` `get`: the key holds the attachment count and `mrt.id`), r187 keys a render object by object,
 * material, render context and lights (`RenderObjects.js` `get`, `_chainKeys`), and frees one only on its object's,
 * material's or geometry's `dispose` event (`RenderObject.js:358-360`). Firing those would also drop the Classic render
 * objects the match warm-up built (T-158), so this disposes the render objects whose context carries one of `mrts`
 * (`RenderObject.js:148` `context`, `RenderContexts.js` `renderState.mrt`). `RenderObject.dispose()` runs the owner's
 * `onDispose` (`RenderObjects.js` `createRenderObject`: pipelines, bindings, nodes, chain map), which drops each program
 * whose `usedTimes` reaches 0 (`Pipelines.js` `delete`). r187 has no public call for this; the e2e check
 * `e2e/presets.ts` (2) fails if a three upgrade moves these fields. Called after a frame without them has drawn.
 * Returns how many it released.
 */
// spec: docs/specs/game/engine/render-kit.md#same-preset-same-pixels
export const releaseRenderObjectsOf = (
  renderer: Renderer,
  mrts: ReadonlySet<unknown>
) => {
  if (mrts.size === 0) return 0;

  const held = renderer as unknown as {
    _objects: null | {
      _renderObjects: Set<{
        readonly context: { readonly mrt: unknown };
        dispose: () => void;
      }>;
    };
  };
  const objects = held._objects?._renderObjects;

  if (objects === undefined) return 0;

  // Collected first: `dispose()` removes each one from the set.
  const stale = [...objects].filter((renderObject) =>
    mrts.has(renderObject.context.mrt)
  );

  for (const renderObject of stale) renderObject.dispose();

  return stale.length;
};
