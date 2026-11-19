// The match's activation and viewport sync (T-059, T-385, T-393 moved them out of the old body). The bus bindings, the
// viewport subscription, the key listeners and the gestures exist only while the scene is active: `activate` attaches
// them and `detach` removes them. `applyViewport` re-applies the match's render-scale cap on the engine's viewport, then
// takes the size it measured (the rig and the labels follow); `activate` takes it once more, for what the viewport
// changed to between the warm-up and now.
import type { RendererPort } from '../../renderer/renderer-binding.ts';
import type { Viewport } from '../../shell/game-bus.ts';
import type { MatchCells } from './frame.ts';

/** Activation. */
export type Activation = Readonly<{
  /** Attaches the bus bindings, the viewport subscription, the key listeners and the gestures; publishes the first UI state. */
  activate: () => void;
  /** Applies the cap, then takes the size the viewport measured. */
  applyViewport: () => void;
  /** Removes the key listeners, the viewport subscription and the bus bindings, in that order. */
  detach: () => void;
}>;

/** What activation binds. */
export type ActivationDeps = Readonly<{
  /** Binds the bus to the renderer's port and returns the function that detaches it. */
  bind: (port: RendererPort) => () => void;
  /** Re-applies the render-scale cap (`holdRenderScaleCap`'s handle). */
  cap: { apply: () => void };
  cells: MatchCells;
  /** Attaches the key and pointer listeners and returns the function that removes them. */
  controls: { attach: () => () => void };
  /** Shows the first UI state. */
  dispatchReady: () => void;
  hud: {
    activate: () => void;
    setLabelsVisible: (visible: boolean) => void;
    setPixelRatio: (dpr: number) => void;
  };
  /** Takes the size the engine's viewport measured. */
  measure: () => Viewport;
  /** Restarts the match from tick 0: the sim loop's reset over the match's clear. */
  reset: () => void;
  /** Fits the camera rig to the viewport. */
  rig: { fit: () => void };
  /** Follows the engine's viewport; returns the function that stops following. */
  subscribe: (listener: () => void) => () => void;
}>;

/**
 * Builds the activation over the match's pieces.
 * @param deps - The pieces.
 * @returns `activate`, `applyViewport` and `detach`.
 */
// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
export const createActivation = (deps: ActivationDeps): Activation => {
  const { cap, cells, hud, rig } = deps;
  /** Detaches the bus bindings (reset, labels, pause). */
  let detachBus: () => void = () => undefined;
  /** Stops following the viewport. */
  let stopResize: () => void = () => undefined;
  /** Removes the key and pointer listeners. */
  let detachControls: () => void = () => undefined;

  /** Applies the pixel-ratio cap to the engine's viewport, then takes the size it measured (the rig and the labels follow). */
  const applyViewport = () => {
    cap.apply();
    cells.viewport = deps.measure();

    if (cells.viewport.deviceWidth === 0 || cells.viewport.deviceHeight === 0) {
      return;
    }

    rig.fit();
    hud.setPixelRatio(cells.viewport.dpr);
  };

  return {
    /**
     * The scene becomes the one the loop draws: attach the bus bindings, the viewport subscription, the key listeners and
     * the gestures, then publish the first UI state. Nothing of the match listens or draws before this.
     */
    activate: () => {
      detachBus = deps.bind({
        /** Restarts the match from tick 0. */
        reset: deps.reset,
        /** Shows or hides the debug labels and the nameplates together (the HUD's label toggle). */
        setLabelsVisible: (visible) => {
          hud.setLabelsVisible(visible);
        },
        /** Freezes or resumes the simulation clock. */
        setPaused: (next) => {
          cells.paused = next;
        }
      });
      // The engine's viewport sizes the renderer and tells the rig first; the match takes the size and the labels' ratio.
      stopResize = deps.subscribe(() => {
        cells.viewport = deps.measure();
        hud.setPixelRatio(cells.viewport.dpr);
      });
      detachControls = deps.controls.attach();
      // `/1`..`/10` in the chat plays gesture N through the sim's `playGr` command (T-181).
      hud.activate();
      // The size the viewport may have changed to between the warm-up and now, at the match's render-scale cap.
      applyViewport();
      deps.dispatchReady();
    },
    applyViewport,
    /** Removes the key listeners, the viewport subscription and the bus bindings. */
    detach: () => {
      detachControls();
      stopResize();
      detachBus();
    }
  };
};
