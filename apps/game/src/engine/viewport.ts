import type { WebGPURenderer } from 'three/webgpu';
// The engine's viewport: the canvas size and the render-scale cap (engine-and-scene.md, "Viewport"). The shell's tracker
// measures the stage and publishes it on the bus (`shell/viewport.ts`); this module applies that size to the renderer once
// per change, before it tells the scenes' subscribers, so a dependent always reads an up-to-date renderer. A scene
// reads the size through its context and never asks the window (owner Q10 of T-370).

import type { GameBus, Viewport } from '../shell/game-bus.ts';

import { devicePreferences, watchPreferences } from './device-preferences.ts';

/** What the context's `viewport` offers a scene. */
// spec: docs/specs/game/engine/engine-and-scene.md#viewport
export type EngineViewport = {
  /** The last size the tracker measured; every field is 0 before the first measure. */
  readonly current: () => Viewport;
  /** Stops following the bus and drops every subscriber. Idempotent. */
  readonly dispose: () => void;
  /** The width in pixels the renderer was last sized to: the device width at the render scale. */
  readonly renderWidth: () => number;
  /**
   * Caps the pixel ratio the renderer draws at (a scene calls this at `activate`): the backing store is the device size
   * times `min(1, cap / dpr)`. Applies the size now and notifies nobody (the canvas keeps its CSS size, so projections do
   * not change). Returns the function that restores the default, no cap, for the scene's disposer.
   */
  readonly setRenderScaleCap: (cap: number) => () => void;
  /** Calls `listener` after each change of the measured size, once the renderer has it; returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
};

/** The cap of a page without an active scene's own: the renderer draws at the device size. */
export const NO_RENDER_SCALE_CAP = Number.POSITIVE_INFINITY;

/** What {@link createViewport} reads and writes. */
export type ViewportOptions = {
  readonly bus: GameBus;
  readonly renderer: Pick<WebGPURenderer, 'setSize'>;
};

/** Creates the viewport over the bus and the renderer; the engine owns it for the page's life. */
// spec: docs/specs/game/engine/engine-and-scene.md#viewport
export const createViewport = ({
  bus,
  renderer
}: ViewportOptions): EngineViewport => {
  let current = bus.getState().viewport;
  let cap = NO_RENDER_SCALE_CAP;
  // The width the backing store was sized to, in a cell: it is read each frame by the match's flare sizing.
  const width = new Uint32Array(1);
  // Unsubscribing replaces the array, so one that unsubscribes mid-delivery does not skip the next.
  let listeners: (() => void)[] = [];
  let disposed = false;

  /** Sizes the backing store to the device size at the render scale; a viewport not measured yet changes nothing. */
  const apply = () => {
    if (current.deviceWidth === 0 || current.deviceHeight === 0) {
      return false;
    }

    const scale = Math.min(
      devicePreferences().resolution / 100,
      cap / current.dpr
    );

    const drawnWidth = Math.round(current.deviceWidth * scale);

    width[0] = drawnWidth;
    renderer.setSize(
      drawnWidth,
      Math.round(current.deviceHeight * scale),
      false
    );

    return true;
  };

  /** A bus change: re-reads the size and, when it moved and is measured, applies it and then notifies. */
  const onBus = () => {
    const next = bus.getState().viewport;

    if (next === current) {
      return;
    }

    current = next;

    if (!apply()) {
      return;
    }

    for (const listener of listeners) {
      listener();
    }
  };

  let lastResolution = devicePreferences().resolution;
  const stopPreferences = watchPreferences(() => {
    const next = devicePreferences().resolution;
    if (next !== lastResolution) {
      lastResolution = next;
      if (apply()) for (const listener of listeners) listener();
    }
  });
  const stopBus = bus.subscribe(onBus);

  return {
    /**
     *
     */
    /** The last measured size. */
    current: () => current,
    /** Stops following the bus; a second call does nothing. */
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;
      stopBus();
      stopPreferences();
      listeners = [];
    },
    /**
     *
     */
    /** The drawn width. */
    renderWidth: () => width[0] ?? 0,
    /** Sets the cap and applies it; the returned function restores no cap. */
    setRenderScaleCap: (next) => {
      cap = next;
      current = bus.getState().viewport;
      apply();

      return () => {
        cap = NO_RENDER_SCALE_CAP;
      };
    },
    /** Adds a listener. */
    subscribe: (listener) => {
      listeners.push(listener);

      return () => {
        listeners = listeners.filter((entry) => entry !== listener);
      };
    }
  };
};
