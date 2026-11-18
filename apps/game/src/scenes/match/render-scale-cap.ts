// The match's render-scale cap on the engine's viewport (T-385): the cap is set when the body is created and its
// restore sits on the scope's disposer from that moment, so a match that is created but never activated, or whose
// transition the scene manager aborts after `create`, still hands the viewport back uncapped.
import type { Disposer } from '../../engine/disposer.ts';
import type { EngineViewport } from '../../engine/viewport.ts';

/** What the match does with its cap after it is held. */
export type RenderScaleCap = {
  /** Sets the cap again and applies the size now (the one restore registered at creation still holds). */
  readonly apply: () => void;
};

/**
 * Sets `cap` on the viewport and registers its restore, once, on `disposer`.
 * @param viewport - The engine's viewport.
 * @param cap - Reads the pixel ratio the match draws at, at most (the Inspector's lever changes it live).
 * @param disposer - The scope's disposer; it restores the default cap.
 * @returns The handle that sets the cap again without registering another restore.
 */
// spec: docs/specs/game/engine/engine-and-scene.md#viewport
export const holdRenderScaleCap = (
  viewport: Pick<EngineViewport, 'setRenderScaleCap'>,
  cap: () => number,
  disposer: Disposer
): RenderScaleCap => {
  disposer.add(viewport.setRenderScaleCap(cap()));

  return {
    /** Sets the cap again at its current value; every restore the viewport hands out does the same, so the registered one covers it. */
    apply: () => {
      viewport.setRenderScaleCap(cap());
    }
  };
};
