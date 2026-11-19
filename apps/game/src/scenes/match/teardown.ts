// The match's two teardowns (T-220, T-386, T-393 moved them out of the old body): `dispose` releases the running match in
// the order it was built, last the world; `failBoot` releases what a boot that failed had created so far, last built
// first. The renderer is the engine's and outlives the match, so neither frees it.

/** What a running match releases, in the order `dispose` calls them. */
export type DisposeParts = Readonly<{
  /** The activation's removal of the key listeners, the viewport subscription and the bus bindings. */
  detach: Release;
  driver: { dispose: Release };
  hud: { dispose: Release };
  inspector: undefined | { dispose: Release };
  matchEffects: { dispose: Release };
  matchNet: { dispose: Release };
  /** The plain ball's geometry and material. */
  projectile: { dispose: Release };
  rig: { dispose: Release };
  simLoop: { dispose: Release };
  sound: { dispose: Release };
  /** Frees the previous session and every entity object. */
  stopMatch: Release;
  /** The uniform-group tracker: the renderer's `info` gets its own methods back. */
  uniformTracker: undefined | { dispose: Release };
  /** The stack, the shadow targets and atlas, the terrain and the statics, the shape templates, the replicas, the drops and the scene objects. */
  world: { dispose: Release };
}>;

/** A release. */
type Release = () => void;

/**
 * Builds the match's `dispose`.
 * @param parts - What the match releases.
 * @returns The function that releases the key listeners and everything the match created.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createDispose = (parts: DisposeParts): Release => {
  /** Releases the bus bindings, the key listeners and everything the match created; the renderer is the engine's. */
  const dispose = () => {
    parts.rig.dispose();
    parts.matchNet.dispose();
    parts.simLoop.dispose();
    parts.detach();
    parts.stopMatch();

    parts.driver.dispose();

    parts.hud.dispose();
    parts.sound.dispose();
    parts.inspector?.dispose();
    parts.matchEffects.dispose();

    // The world last, as it was created first (T-220).
    parts.world.dispose();

    parts.projectile.dispose();
    // The renderer is the engine's and outlives this match: its `info` gets its own methods back.
    parts.uniformTracker?.dispose();
  };

  return dispose;
};

/** What a failed boot releases besides `built`. */
export type BootOwned = {
  /** Each resource's release, registered when it is built. */
  readonly built: Release[];
  hud?: { dispose: Release };
  inspector: undefined | { dispose: Release };
  uniformTracker: undefined | { dispose: Release };
  world?: { dispose: Release };
};

/**
 * Builds the boot's `fail`: it releases the resources of `built` last built first, then the tracker, the HUD, the world
 * and the Inspector, and returns the failure that stopped the boot.
 * @param owned - What the boot owns so far (read at the failure).
 * @returns The function a failed boot step returns through.
 */
// spec: docs/specs/game/scenes/match.md#the-scene
export const createFailBoot = (owned: BootOwned) => {
  /** Releases what the boot created so far and returns the failure that stopped it; the renderer is the engine's. */
  const fail = (error: Error) => {
    for (let index = owned.built.length - 1; index >= 0; index -= 1) {
      owned.built[index]?.();
    }

    owned.built.length = 0;
    owned.uniformTracker?.dispose();
    owned.hud?.dispose();
    owned.world?.dispose();
    owned.inspector?.dispose();

    return error;
  };

  return fail;
};
