// Where a networked match keeps its durable checkpoint (spec: match.md, "Reconnecting"): the module's checkpoint
// bytes for one room, so a reload, a new tab or both peers coming back can resume the same match. IndexedDB, because
// the bytes grow with the match and must not block the page while they are written. I/O at the edge: the net session
// is given a store and never opens a database itself.

/** What the net session reads and writes: one checkpoint, for the room the store was made for. */
export type CheckpointStore = {
  /** Forgets the checkpoint (the match is over or abandoned). */
  readonly clear: () => void;
  /** The checkpoint, or undefined when there is none or it cannot be read. */
  readonly load: () => Promise<Uint8Array | undefined>;
  /** Replaces the checkpoint. Writes are queued in order; a failed write is dropped (the next one replaces it). */
  readonly save: (bytes: Uint8Array) => void;
};

/** The database and its one object store. */
const DATABASE = 'botzin.match';
const STORE = 'checkpoints';

/** Opens the database, creating its store on first use. */
const openDatabase = (factory: IDBFactory) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DATABASE, 1);

    request.addEventListener('upgradeneeded', () => {
      request.result.createObjectStore(STORE);
    });
    request.addEventListener('success', () => {
      resolve(request.result);
    });
    request.addEventListener('error', () => {
      reject(request.error ?? new Error('cannot open the checkpoint store'));
    });
  });

/** Runs one request in its own transaction and resolves with its result. */
const run = <T>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  make: (store: IDBObjectStore) => IDBRequest<T>
) =>
  new Promise<T>((resolve, reject) => {
    const request = make(database.transaction(STORE, mode).objectStore(STORE));

    request.addEventListener('success', () => {
      resolve(request.result);
    });
    request.addEventListener('error', () => {
      reject(request.error ?? new Error('checkpoint request failed'));
    });
  });

/**
 * A checkpoint store over IndexedDB under `key` (the room id, plus whatever scope the caller adds, such as the player
 * profile). Without IndexedDB (a private window that refuses it, a test) it keeps nothing and loads nothing.
 */
// spec: docs/specs/game/scenes/match.md#reconnecting
export const createIndexedDbCheckpoints = (
  key: string,
  factory: IDBFactory | undefined = typeof indexedDB === 'undefined'
    ? undefined
    : indexedDB
): CheckpointStore => {
  const database =
    factory === undefined
      ? Promise.resolve(undefined)
      : openDatabase(factory).catch(() => undefined);
  let queue: Promise<unknown> = Promise.resolve();

  /** Queues one write after the earlier ones; a failure is dropped. */
  const enqueue = (work: (opened: IDBDatabase) => Promise<unknown>) => {
    queue = queue
      .then(() => database)
      .then((opened) => (opened === undefined ? undefined : work(opened)))
      .catch(() => undefined);
  };

  return {
    /** Deletes the checkpoint, after the queued writes. */
    clear: () => {
      enqueue((opened) =>
        run(opened, 'readwrite', (store) => store.delete(key))
      );
    },
    /** Reads the checkpoint. */
    load: async () => {
      const opened = await database;

      if (opened === undefined) {
        return undefined;
      }

      const value: unknown = await run(opened, 'readonly', (store) =>
        store.get(key)
      ).catch(() => undefined);

      return value instanceof Uint8Array ? value : undefined;
    },
    /** Queues a write of the checkpoint. */
    save: (bytes) => {
      enqueue((opened) =>
        run(opened, 'readwrite', (store) => store.put(bytes, key))
      );
    }
  };
};
