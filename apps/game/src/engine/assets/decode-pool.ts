// The decode pool: decoding is CPU work, so it has its own bound, separate from the network's. The decoders
// themselves (ImageBitmap, the engine's one KTX2Loader, GLTFLoader, AudioBuffer) are injected by the engine.

/** The pool's handle. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export type DecodePool = {
  /** Rejects queued tasks with an abort; running ones finish. */
  readonly dispose: () => void;
  /** Runs `task` when a slot is free; rejects at once with an abort when `signal` is already aborted. */
  readonly run: <Value>(
    task: () => Promise<Value>,
    signal?: AbortSignal
  ) => Promise<Value>;
  /** Tasks running now (for tests). */
  readonly running: () => number;
};

/** The pool's bound: `hardwareConcurrency - 1` at most, at least 1. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export const decodeLimit = (hardwareConcurrency: number | undefined): number =>
  Math.max(1, (hardwareConcurrency ?? 2) - 1);

type Waiting = {
  readonly reject: (error: unknown) => void;
  readonly start: () => void;
};

/** Creates a pool running at most `limit` tasks at once. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export const createDecodePool = (limit: number): DecodePool => {
  const bound = Math.max(1, limit);
  const queue: Waiting[] = [];
  let active = 0;
  let disposed = false;

  /** Starts waiting tasks while there is a free slot. */
  const pump = () => {
    while (active < bound) {
      const next = queue.shift();

      if (next === undefined) return;

      active += 1;
      next.start();
    }
  };

  /** Runs a task when a decode slot is free. */
  const run = <Value>(
    task: () => Promise<Value>,
    signal?: AbortSignal
  ): Promise<Value> => {
    if (disposed || signal?.aborted === true) {
      return Promise.reject(new DOMException('aborted', 'AbortError'));
    }

    return new Promise<Value>((resolve, reject) => {
      queue.push({
        reject,
        /** Opens the gate so the queued download begins. */
        start: () => {
          if (signal?.aborted === true) {
            active -= 1;
            reject(new DOMException('aborted', 'AbortError'));
            pump();

            return;
          }

          task()
            .then(resolve, reject)
            .finally(() => {
              active -= 1;
              pump();
            });
        }
      });
      pump();
    });
  };

  /** Releases everything this owner holds; it is inert after. */
  const dispose = () => {
    disposed = true;

    for (const waiting of queue.splice(0)) {
      waiting.reject(new DOMException('aborted', 'AbortError'));
    }
  };

  return { dispose, run, /** Tasks running now. */ running: () => active };
};
