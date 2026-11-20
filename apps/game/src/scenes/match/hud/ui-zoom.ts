// spec: docs/specs/game/scenes/match.md#the-hud
// The canvas HUD's one UI-scale seam (ADR 0035 Decision 5, T-420): the radar, the wind compass and the nameplates grow and
// shrink with the DOM HUD's user multiplier. The multiplier is the bus's `settings.userScale`, read when the bus's state
// changes (a subscription, never per frame); the zoom is the DOM layer's effective scale over the 4:3 box fit
// (`classicZoom`), worked out again only when the multiplier or the stage's CSS size changes. The frame path compares
// two numbers and the multiplier; it allocates nothing.
import type { GameBus } from '../../../shell/game-bus.ts';

import { classicZoom } from '../../../shell/hud/classic-layout.ts';

/** The stage the canvas HUD lays out in: the viewport's CSS size. */
type Stage = { readonly cssHeight: number; readonly cssWidth: number };

/** Creates the seam; `follow` attaches it to a bus, `sync` tells whether the zoom changed for this frame's stage. */
export const createUiZoom = () => {
  // The user's multiplier as the bus last had it, and the inputs the zoom was last worked out from.
  let user = 1;
  let zoom = 1;
  let zoomUser = 1;
  let zoomWidth = Number.NaN;
  let zoomHeight = Number.NaN;

  return {
    /**
     * Reads the multiplier now and after every change of the bus's state; returns the unsubscribe, which the caller
     * registers with its disposer.
     */
    follow: (bus: Pick<GameBus, 'getState' | 'subscribe'>) => {
      /** Copies the multiplier out of the state (a number; nothing allocated). */
      const read = () => {
        user = bus.getState().settings.userScale;
      };

      read();

      return bus.subscribe(read);
    },
    /**
     * Works the zoom out again when the multiplier or the stage's CSS size changed since the last call, and returns
     * whether it changed; an empty stage keeps the zoom it has. Cheap enough for every frame.
     */
    sync: (stage: Stage) => {
      if (
        !(stage.cssWidth > 0 && stage.cssHeight > 0) ||
        (stage.cssWidth === zoomWidth &&
          stage.cssHeight === zoomHeight &&
          user === zoomUser)
      ) {
        return false;
      }

      zoomWidth = stage.cssWidth;
      zoomHeight = stage.cssHeight;
      zoomUser = user;

      const next = classicZoom(zoomWidth, zoomHeight, user);

      if (next === zoom) {
        return false;
      }

      zoom = next;

      return true;
    },
    /** The zoom `sync` last worked out: 1 until the multiplier or the box clamp moves it. */
    zoom: () => zoom
  };
};

/** The seam: the success value of {@link createUiZoom}. */
export type UiZoom = ReturnType<typeof createUiZoom>;
