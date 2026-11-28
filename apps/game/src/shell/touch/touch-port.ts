// spec: docs/specs/ui/touch.md#the-controls-seam
// How the touch layer reaches the match's controls. It lives in the shell because the shell, the engine and the match
// scene all reach it (the import zones let each import a shell module, never a scene's). The composition root (`Game.tsx`) creates one port per mount and
// hands it to the engine (every scene sees it in its context) and to the touch layer. The match sets it to its
// controller's `touch` entries while its bindings are attached and back to null when they detach; a spectator never
// sets it. The layer reads `current()` in its handlers, so a restart or a spectator needs no new wiring.

/**
 * The device-neutral entries the touch layer drives (`scenes/match/controls.ts` `createControls().touch`). Each gates
 * itself on the `global` hotkey scope; `reset` releases everything the layer holds.
 */
export type TouchControls = {
  /** The stick: x right, y forward, -1 to 1, rounded to the 1/16 lattice by the controls. */
  readonly axes: (x: number, y: number) => void;
  /** Next (1) or previous (-1) tray weapon (`changeWeapon`). */
  readonly cycle: (direction: -1 | 1) => void;
  /** Equips tray slot 0..9. */
  readonly equip: (slot: number) => void;
  /** Holds or releases the trigger; only a change of state counts. */
  readonly fire: (down: boolean) => void;
  /** Holds or releases free look. */
  readonly freeLook: (on: boolean) => void;
  /** One jump. */
  readonly jump: () => void;
  /** Turns and pitches by mouse pixels. */
  readonly look: (dx: number, dy: number) => void;
  /** `tabPlayers`: the next bot. */
  readonly nextBot: () => void;
  /** Releases the stick, the trigger, free look and the camera latches. */
  readonly reset: () => void;
  /**
   * Holds or lets go of the first-person scope (`setFirstPerson`, the held `E`); letting go restores the camera the
   * scope replaced (a pinch's rung).
   */
  readonly scope: (on: boolean) => void;
  /** Opens or closes the player list (touch-only starts it closed). */
  readonly setPlayerList: (open: boolean) => void;
  /** `togglePlayerList` (`F2`). */
  readonly togglePlayerList: () => void;
  /** `toggleTrajectoryHud` (`t`). */
  readonly toggleTrajectory: () => void;
  /** One rung of the zoom ladder toward the scope (1) or the map (-1). */
  readonly zoom: (direction: -1 | 1) => void;
};

/** The one mutable link between the touch layer and the attached controls. */
export type TouchPort = {
  /** The attached controls' touch entries, or null when no player bindings are attached. */
  readonly current: () => null | TouchControls;
  /**
   * Replaces the controls and tells the listeners.
   * @param next the attached controls, or null on detach
   */
  readonly set: (next: null | TouchControls) => void;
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
export const createTouchPort = (): TouchPort => {
  let controls: null | TouchControls = null;
  const listeners = new Set<() => void>();
  return {
    /** The attached controls. */
    current: () => controls,
    /** Replaces the attached controls. */
    set: (next) => {
      if (next === controls) return;
      // The detached controls drop what the layer held (the stick, the trigger) before the link moves.
      controls?.reset();
      controls = next;
      for (const listener of listeners) listener();
    },
    /** Adds a listener. */
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
};
