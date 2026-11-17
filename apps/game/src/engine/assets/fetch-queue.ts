// The engine's fetch queue: two priority lanes, a bound on concurrent requests, de-duplication of in-flight requests
// by URL, every caller's abort signal honoured, one retry for a transient failure and none after an abort, and the
// file size checked as it arrives. Action path only.

/** The queue's handle. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export type FetchQueue = {
  /** Aborts every request; later requests reject. */
  readonly dispose: () => void;
  /** Fetches `url`'s bytes; requests for one URL in flight share one network request. */
  readonly fetchBytes: (
    url: string,
    request: FetchRequest
  ) => Promise<Uint8Array>;
  /** How many network requests are queued or running (for tests). */
  readonly inFlight: () => number;
};

/** What the queue is built from. */
export type FetchQueueOptions = {
  /** The most requests running at once. */
  readonly concurrency?: number;
  /** `globalThis.fetch` in the engine; a fake in tests. */
  readonly fetch: (
    url: string,
    init: { signal: AbortSignal }
  ) => Promise<Response>;
};

/** One caller's request. */
export type FetchRequest = {
  /** The size the manifest promises; the file fails as soon as it is exceeded, and when it ends short. */
  readonly expectedBytes?: number;
  /** Called with each chunk's byte count as it arrives. */
  readonly onProgress?: (deltaBytes: number) => void;
  readonly priority: Priority;
  readonly signal?: AbortSignal;
};

/** `high` is blocking work; `low` is deferred work that fills idle capacity. */
export type Priority = 'high' | 'low';

/** A failed fetch: an HTTP status, a size mismatch or a network error after its retry. */
export class FetchError extends Error {
  override name = 'FetchError';

  /** Whether one retry may help (a network error or a 5xx). */
  readonly transient: boolean;

  /** Builds the error. */
  constructor(message: string, transient: boolean, options?: ErrorOptions) {
    super(message, options);
    this.transient = transient;
  }
}

/** The error an aborted request rejects with. */
export const abortError = (): DOMException =>
  new DOMException('aborted', 'AbortError');

/** Whether `error` is an abort. */
export const isAbortError = (error: unknown): error is DOMException =>
  error instanceof DOMException && error.name === 'AbortError';

type Entry = {
  callers: number;
  readonly controller: AbortController;
  readonly progress: Set<(deltaBytes: number) => void>;
  readonly promise: Promise<Uint8Array>;
  readonly start: () => void;
  started: boolean;
};

/** Reads a response body, checking the size against `expectedBytes` as chunks arrive. */
const readBody = async (
  response: Response,
  url: string,
  expectedBytes: number | undefined,
  onChunk: (deltaBytes: number) => void
): Promise<Uint8Array> => {
  const reader = response.body?.getReader();

  if (reader === undefined) {
    const bytes = new Uint8Array(await response.arrayBuffer());

    onChunk(bytes.byteLength);

    if (expectedBytes !== undefined && bytes.byteLength !== expectedBytes) {
      throw new FetchError(
        `${url}: ${String(bytes.byteLength)} bytes, expected ${String(expectedBytes)}`,
        false
      );
    }

    return bytes;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    total += value.byteLength;

    if (expectedBytes !== undefined && total > expectedBytes) {
      await reader.cancel();
      throw new FetchError(
        `${url}: more than the expected ${String(expectedBytes)} bytes`,
        false
      );
    }

    chunks.push(value);
    onChunk(value.byteLength);
  }

  if (expectedBytes !== undefined && total !== expectedBytes) {
    throw new FetchError(
      `${url}: ${String(total)} bytes, expected ${String(expectedBytes)}`,
      false
    );
  }

  const bytes = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
};

/** Creates the queue. */
// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
export const createFetchQueue = (options: FetchQueueOptions): FetchQueue => {
  const concurrency = Math.max(1, options.concurrency ?? 6);
  const entries = new Map<string, Entry>();
  const lanes: Record<Priority, Entry[]> = { high: [], low: [] };
  let running = 0;
  let disposed = false;

  /** Starts queued entries while there is capacity, `high` first. */
  const pump = () => {
    while (running < concurrency) {
      const next = lanes.high.shift() ?? lanes.low.shift();

      if (next === undefined) return;
      if (next.controller.signal.aborted) {
        // Settles at once: `download` sees the abort before any network work.
        next.start();
        continue;
      }

      running += 1;
      next.started = true;
      next.start();
    }
  };

  /** One network attempt for `url`, then one retry on a transient failure unless aborted. */
  const download = async (
    url: string,
    entry: Entry,
    expectedBytes: number | undefined
  ) => {
    /** Fans a chunk's size out to every caller still listening. */
    const onChunk = (deltaBytes: number) => {
      for (const listener of entry.progress) listener(deltaBytes);
    };

    /** Whether the shared request was aborted (re-read after every await). */
    const isAborted = () => entry.controller.signal.aborted;

    if (isAborted()) throw abortError();

    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await options.fetch(url, {
          signal: entry.controller.signal
        });

        if (!response.ok) {
          throw new FetchError(
            `${url}: HTTP ${String(response.status)}`,
            response.status >= 500
          );
        }

        return await readBody(response, url, expectedBytes, onChunk);
      } catch (cause) {
        if (isAborted() || isAbortError(cause)) throw abortError();

        const transient =
          cause instanceof FetchError
            ? cause.transient
            : cause instanceof TypeError;

        if (!transient || attempt >= 1) {
          throw cause instanceof FetchError
            ? cause
            : new FetchError(`${url}: ${String(cause)}`, true, { cause });
        }
      }
    }
  };

  /** Creates the shared entry for `url` and queues it in `priority`'s lane. */
  const enqueue = (
    url: string,
    priority: Priority,
    expectedBytes: number | undefined
  ): Entry => {
    const controller = new AbortController();
    /** Opens the gate so the queued download begins. */
    let start: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      start = resolve;
    });
    const entry: Entry = {
      callers: 0,
      controller,
      progress: new Set(),
      promise: gate
        .then(() => download(url, entry, expectedBytes))
        .finally(() => {
          if (entry.started) running -= 1;
          if (entries.get(url) === entry) entries.delete(url);
          pump();
        }),
      /** Opens the gate so the queued download begins. */
      start: () => {
        start();
      },
      started: false
    };

    // A caller that awaits another's promise sees the rejection; this one keeps an unobserved one quiet.
    entry.promise.catch(() => undefined);
    entries.set(url, entry);
    lanes[priority].push(entry);
    pump();

    return entry;
  };

  /** Fetches a URL's bytes, joining a request already in flight for it. */
  const fetchBytes = (
    url: string,
    request: FetchRequest
  ): Promise<Uint8Array> => {
    if (disposed || request.signal?.aborted === true)
      return Promise.reject(abortError());

    const existing = entries.get(url);
    const entry =
      existing ?? enqueue(url, request.priority, request.expectedBytes);

    // A `high` request for a URL queued as `low` moves it to the `high` lane.
    if (
      existing !== undefined &&
      !existing.started &&
      request.priority === 'high'
    ) {
      const at = lanes.low.indexOf(existing);

      if (at !== -1) {
        lanes.low.splice(at, 1);
        lanes.high.push(existing);
      }
    }

    entry.callers += 1;

    const listener = request.onProgress;

    if (listener !== undefined) entry.progress.add(listener);

    return new Promise<Uint8Array>((resolve, reject) => {
      let settled = false;

      /** Leaves the shared request: the last caller to leave aborts it. */
      const leave = () => {
        if (settled) return;
        settled = true;
        if (listener !== undefined) entry.progress.delete(listener);
        entry.callers -= 1;
        request.signal?.removeEventListener('abort', onAbort);
      };

      /** This caller aborted: reject it at once; abort the network request when nobody else waits. */
      const onAbort = () => {
        if (settled) return;
        leave();
        if (entry.callers === 0) {
          entry.controller.abort();
          // Out of the map at once: a new caller for this URL starts a fresh request instead of joining an aborted one.
          if (entries.get(url) === entry) entries.delete(url);

          if (!entry.started) {
            for (const lane of [lanes.high, lanes.low]) {
              const at = lane.indexOf(entry);

              if (at !== -1) lane.splice(at, 1);
            }

            entry.start();
          }
        }
        reject(abortError());
      };

      request.signal?.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (bytes) => {
          if (settled) return;
          leave();
          resolve(bytes);
        },
        (error: unknown) => {
          if (settled) return;
          leave();
          reject(
            error instanceof Error || error instanceof DOMException
              ? error
              : new Error(String(error))
          );
        }
      );
    });
  };

  /** Releases everything this owner holds; it is inert after. */
  const dispose = () => {
    disposed = true;

    for (const entry of entries.values()) entry.controller.abort();

    for (const entry of [...lanes.high, ...lanes.low]) entry.start();

    lanes.high.length = 0;
    lanes.low.length = 0;
  };

  return {
    dispose,
    fetchBytes,
    /** Network requests queued or running. */ inFlight: () => entries.size
  };
};
