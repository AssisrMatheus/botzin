// The disposer every scope registers its resources with: listeners, GPU objects, subscriptions, lever bindings, asset
// leases and audio nodes. A resource registered with the scope that created it dies with that scope.

/** A teardown registry: `add` returns an early remover, `dispose` runs the rest in reverse order. */
// spec: docs/specs/game/engine/engine-and-scene.md#disposal
export type Disposer = {
  /**
   * Registers `teardown`; returns a function that runs it now and removes it (once; later calls do nothing). After
   * `dispose`, `add` runs `teardown` at once and returns a no-op.
   */
  readonly add: (teardown: () => void) => () => void;
  /** Runs every registered teardown, last registered first. Idempotent. Rethrows after all have run if any threw. */
  readonly dispose: () => void;
  /** Whether `dispose` has run. */
  readonly isDisposed: () => boolean;
  /** How many teardowns are registered and not yet run (for leak checks in tests). */
  readonly size: () => number;
};

/** Thrown by `dispose` when two or more teardowns threw; every teardown still ran. */
export class DisposeError extends AggregateError {
  override name = 'DisposeError';
}

/** Creates an empty disposer. */
// spec: docs/specs/game/engine/engine-and-scene.md#disposal
export const createDisposer = (): Disposer => {
  // Removed entries become `undefined`, so an early removal does not shift the slots of later ones. When every entry
  // has been removed early the array is emptied and `epoch` moves on, so a stale remover cannot reach a new entry.
  const teardowns: ((() => void) | undefined)[] = [];
  let live = 0;
  let epoch = 0;
  let disposed = false;

  /** Registers a teardown, or runs it at once after dispose. */
  const add = (teardown: () => void) => {
    if (disposed) {
      teardown();

      return () => undefined;
    }

    const slot = teardowns.length;
    const addedIn = epoch;

    teardowns.push(teardown);
    live += 1;

    return () => {
      const entry = addedIn === epoch ? teardowns[slot] : undefined;

      if (entry === undefined) {
        return;
      }

      teardowns[slot] = undefined;
      live -= 1;

      if (live === 0) {
        teardowns.length = 0;
        epoch += 1;
      }

      entry();
    };
  };

  /** Runs every teardown, last first, then rethrows what they threw. */
  const dispose = () => {
    if (disposed) {
      return;
    }

    disposed = true;

    const errors: unknown[] = [];

    for (let slot = teardowns.length - 1; slot >= 0; slot -= 1) {
      const entry = teardowns[slot];

      if (entry === undefined) {
        continue;
      }

      teardowns[slot] = undefined;
      live -= 1;

      try {
        entry();
      } catch (error) {
        errors.push(error);
      }
    }

    teardowns.length = 0;

    if (errors.length === 1) {
      throw errors[0];
    }

    if (errors.length > 1) {
      throw new DisposeError(
        errors,
        `${String(errors.length)} teardowns threw`
      );
    }
  };

  return {
    add,
    dispose,
    /** Whether `dispose` has run. */
    isDisposed: () => disposed,
    /** Teardowns registered and not yet run. */
    size: () => live
  };
};
