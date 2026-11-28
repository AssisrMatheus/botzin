// spec: docs/specs/ui/gamepad.md#the-pad-seam
// How the pad reaches the match's controls: the same one-mutable-link port as the touch layer's (`touch-port.ts`),
// over the pad's own entries. The composition root (`Game.tsx`) creates one per mount and hands it to the engine; the
// match sets it to its controller's `pad` entries while its bindings are attached and back to null on detach; a
// spectator never sets it.
import type { TouchControls } from '../touch/touch-port.ts';

/**
 * The pad's entries (`scenes/match/controls.ts` `createControls().pad`): the touch entries over the pad's own stick,
 * trigger bit and free-look latch, plus the first-person toggle of Y. Each gates itself on the `global` hotkey scope.
 */
export type PadControls = TouchControls & {
  /**
   * Holds or releases precision, the look sensitivity's Precision share (B; port rule, owner 2026-11-28).
   * @param down held
   */
  readonly precision: (down: boolean) => void;
  /** Third person, or first person at the default FOV. */
  readonly toggleFirstPerson: () => void;
};

/** The one mutable link between the pad and the attached controls. */
export type PadPort = {
  /** The attached controls' pad entries, or null when no player bindings are attached. */
  readonly current: () => null | PadControls;
  /**
   * Replaces the controls (the detached ones release what the pad held) and tells the listeners.
   * @param next the attached controls, or null on detach
   */
  readonly set: (next: null | PadControls) => void;
  /**
   * Calls `listener` after every `set`.
   * @param listener the listener
   * @returns the function that stops it
   */
  readonly subscribe: (listener: () => void) => () => void;
};

/**
 * Creates an empty port.
 * @returns the port
 */
export const createPadPort = (): PadPort => {
  let controls: null | PadControls = null;
  let listeners: readonly (() => void)[] = [];
  return {
    /** The attached controls. */
    current: () => controls,
    /** Replaces the controls. */
    set: (next) => {
      if (next === controls) return;
      controls?.reset();
      controls = next;
      for (const listener of listeners) listener();
    },
    /** Adds a listener. */
    subscribe: (listener) => {
      listeners = [...listeners, listener];
      return () => {
        listeners = listeners.filter((item) => item !== listener);
      };
    }
  };
};
