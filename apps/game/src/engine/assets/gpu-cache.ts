// The GPU content cache: a generic content-keyed lease cache owned by the engine and shared by every scene. It knows
// nothing about shapes: the caller passes the content key and a builder from `render-kit/`. Zero-lease entries are kept
// across scene swaps on purpose; over the byte budget, they go oldest release first. A leased entry is never evicted.

/** What a builder returns: the shared value, the bytes it holds on the GPU, and how to free it. */
export type GpuBuild<Value> = {
  readonly bytes: number;
  readonly dispose: () => void;
  readonly value: Value;
};

/** The cache's handle. */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export type GpuContentCache = {
  /**
   * Takes one lease on content `id`, building it with `build` the first time. Checks the budget on the action path and
   * evicts zero-lease entries, oldest release first, when the new entry would pass it.
   */
  readonly acquire: <Value>(id: number, build: () => GpuBuild<Value>) => Value;
  /**
   * {@link acquire} for a builder that loads: callers of one `id` while it loads share one build, each holds a lease
   * once it resolves, and a build that rejects leaves no entry and no lease. After `dispose` a finished build is freed
   * at once and the call rejects.
   */
  readonly acquireAsync: <Value>(
    id: number,
    build: () => Promise<GpuBuild<Value>>
  ) => Promise<Value>;
  /** Accounts for a change to a cached resource and evicts idle entries if the new size exceeds the budget. */
  readonly adjustBytes: (id: number, delta: number) => void;
  /** Builders run so far, loads included (the debug seam's count: a scene loaded again builds nothing it holds). */
  readonly builds: () => number;
  /** Bytes held by every entry. */
  readonly bytes: () => number;
  /** Frees every entry; the cache is empty after. */
  readonly dispose: () => void;
  /** Entries cached, leased or not. */
  readonly entries: () => number;
  /** Frees every zero-lease entry (test and debug builds: the baseline check after a scene). */
  readonly flush: () => void;
  /** Maps a content hash (a bundle file's `sha256`) to its small integer id, once. */
  readonly idOf: (contentHash: string) => number;
  /** Leases held on `id`. */
  readonly leases: (id: number) => number;
  /** Gives one lease back; a release with none held is ignored. The entry stays cached. */
  readonly release: (id: number) => void;
};

/** What the cache is built from. */
export type GpuContentCacheOptions = {
  /** The total byte budget; an engine option. */
  readonly budgetBytes: number;
  /** Logs the over-budget diagnostic, once, with the figures. */
  readonly warn?: (
    message: string,
    data: Readonly<Record<string, number>>
  ) => void;
};

type GpuEntry = {
  readonly build: GpuBuild<unknown>;
  bytes: number;
  leases: number;
  /** Order of its last release to zero leases; the oldest is evicted first. */
  releasedAt: number;
};

/** Creates an empty cache. */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const createGpuContentCache = (
  options: GpuContentCacheOptions
): GpuContentCache => {
  const ids = new Map<string, number>();
  const entries = new Map<number, GpuEntry>();
  let total = 0;
  let releases = 0;
  let warned = false;
  let builds = 0;
  let disposed = false;
  /** Loads in flight by id, with the callers waiting on each. */
  const loading = new Map<
    number,
    { readonly done: Promise<GpuEntry>; waiters: number }
  >();

  /** Frees one entry. */
  const evict = (id: number, entry: GpuEntry) => {
    entries.delete(id);
    total -= entry.bytes;
    entry.build.dispose();
  };

  /** Evicts zero-lease entries, oldest release first, until `incoming` more bytes fit or none is left. */
  const makeRoom = (incoming: number) => {
    while (total + incoming > options.budgetBytes) {
      let oldestId = -1;
      let oldest: GpuEntry | undefined;

      for (const [id, entry] of entries) {
        if (
          entry.leases === 0 &&
          (oldest === undefined || entry.releasedAt < oldest.releasedAt)
        ) {
          oldestId = id;
          oldest = entry;
        }
      }

      if (oldest === undefined) {
        if (!warned) {
          warned = true;
          options.warn?.(
            'GPU content cache over budget with every entry leased',
            {
              budgetBytes: options.budgetBytes,
              heldBytes: total,
              incomingBytes: incoming
            }
          );
        }

        return;
      }

      evict(oldestId, oldest);
    }
  };

  /** Takes one lease, loading or building the first time. */
  const acquire = <Value>(id: number, build: () => GpuBuild<Value>): Value => {
    const existing = entries.get(id);

    if (existing !== undefined) {
      existing.leases += 1;

      return existing.build.value as Value;
    }

    builds += 1;

    const built = build();

    makeRoom(built.bytes);
    entries.set(id, {
      build: built,
      bytes: built.bytes,
      leases: 1,
      releasedAt: 0
    });
    total += built.bytes;

    return built.value;
  };

  /** Takes one lease, loading the first time; callers of one id in flight share the load. */
  const acquireAsync = async <Value>(
    id: number,
    build: () => Promise<GpuBuild<Value>>
  ): Promise<Value> => {
    const existing = entries.get(id);

    if (existing !== undefined) {
      existing.leases += 1;

      return existing.build.value as Value;
    }

    let pending = loading.get(id);

    if (pending === undefined) {
      builds += 1;

      const started: { readonly done: Promise<GpuEntry>; waiters: number } = {
        done: build().then(
          (built) => {
            loading.delete(id);

            if (disposed) {
              built.dispose();
              throw new Error('GPU content cache disposed while loading');
            }

            makeRoom(built.bytes);

            // Every caller waiting holds its lease from the moment the entry exists, so no eviction can take it between.
            const entry: GpuEntry = {
              build: built,
              bytes: built.bytes,
              leases: started.waiters,
              releasedAt: 0
            };

            entries.set(id, entry);
            total += built.bytes;

            return entry;
          },
          (error: unknown) => {
            loading.delete(id);

            throw error;
          }
        ),
        waiters: 0
      };

      pending = started;
      loading.set(id, started);
    }

    pending.waiters += 1;

    return (await pending.done).build.value as Value;
  };

  /** Gives one lease back. */
  const release = (id: number) => {
    const entry = entries.get(id);

    if (entry === undefined || entry.leases === 0) return;

    entry.leases -= 1;

    if (entry.leases === 0) {
      releases += 1;
      entry.releasedAt = releases;
    }
  };

  /** Frees every zero-lease entry. */
  const flush = () => {
    for (const [id, entry] of [...entries]) {
      if (entry.leases === 0) evict(id, entry);
    }
  };

  /** The small integer id of a content hash. */
  const idOf = (contentHash: string) => {
    let id = ids.get(contentHash);

    if (id === undefined) {
      id = ids.size + 1;
      ids.set(contentHash, id);
    }

    return id;
  };

  return {
    acquire,
    acquireAsync,
    /** Rechecks the budget on resource replacement, outside the frame loop. */
    adjustBytes: (id, delta) => {
      const entry = entries.get(id);
      if (entry === undefined || delta === 0) return;
      entry.bytes += delta;
      total += delta;
      if (delta > 0) makeRoom(0);
    },
    /** Builders run so far. */
    builds: () => builds,
    /** Bytes the cache holds. */
    bytes: () => total,
    /** Releases everything this owner holds; it is inert after. */
    dispose: () => {
      disposed = true;
      for (const [id, entry] of [...entries]) evict(id, entry);
    },
    /** Entries the cache holds. */
    entries: () => entries.size,
    flush,
    idOf,
    /** Leases held on a name or id. */
    leases: (id) => entries.get(id)?.leases ?? 0,
    release
  };
};
