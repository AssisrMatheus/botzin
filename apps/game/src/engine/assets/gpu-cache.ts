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

  /** Frees one entry. */
  const evict = (id: number, entry: GpuEntry) => {
    entries.delete(id);
    total -= entry.build.bytes;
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

    const built = build();

    makeRoom(built.bytes);
    entries.set(id, { build: built, leases: 1, releasedAt: 0 });
    total += built.bytes;

    return built.value;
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
    /** Bytes the cache holds. */
    bytes: () => total,
    /** Releases everything this owner holds; it is inert after. */
    dispose: () => {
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
