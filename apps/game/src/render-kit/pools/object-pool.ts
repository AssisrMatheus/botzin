// The object pool: fewer, heavier things with their own objects (projectile views, voices, labels) reused instead of
// built and thrown away. A scene makes its pools in `create`, sized for its expected peak, so the steady state builds
// nothing; it takes an object on the action path where a thing appears and gives it back where the thing goes. The pool
// imports nothing from a scene or the renderer (file-layout.md, "Import zones").

/** A pool of objects of type `T`. */
export type Pool<T> = {
  /** Takes the most recently released idle object (already reset by its release), or builds one when none is idle. */
  acquire: () => PoolHandle;
  /** Frees every object, idle or out, once; the pool refuses use afterwards. */
  dispose: () => void;
  /** The object a handle names, or `undefined` once the handle is stale (its object was released) or the pool is gone. */
  get: (handle: PoolHandle) => T | undefined;
  /** The objects idle now. */
  idle: () => number;
  /** The objects out now. */
  out: () => number;
  /** Resets the object and keeps it idle (or disposes it beyond `maxRetained`), making the handle stale. Throws on a handle not out (an aliasing bug). */
  release: (handle: PoolHandle) => void;
  /** The objects the pool holds now, idle and out. */
  size: () => number;
};

/**
 * A slot of a pool and its generation in one number: the low 20 bits the slot index, the next 10 the generation, so a
 * handle is a small integer (no heap number is made when one is returned).
 */
export type PoolHandle = number;

/** What a pool is made of. */
export type PoolOptions<T> = Readonly<{
  /** Builds one object; runs only when no object is idle (and once per slot of `size`, when the pool is made). */
  create: () => T;
  /** Frees one object; runs once for each object the pool ever built. */
  dispose: (object: T) => void;
  /** Logs a pool that grows past `size`; called once per pool with the message. */
  log?: (message: string) => void;
  /** At most this many objects stay idle; one released beyond it is disposed. Omitted keeps every released object. */
  maxRetained?: number;
  /** The pool's name in its growth message. */
  name?: string;
  /** Makes a released object as fresh as a built one; runs once per release that keeps the object, never on a new object or on one that is disposed. */
  reset: (object: T) => void;
  /** How many objects `createPool` builds up front: the expected peak of objects out at once. */
  size?: number;
}>;

/** The slot index takes the low bits of a handle. */
const INDEX_BITS = 20;
const SLOT_LIMIT = 2 ** INDEX_BITS;
const INDEX_MASK = SLOT_LIMIT - 1;
/** A slot whose generation reaches this is retired, so no handle can come round again. */
const GENERATION_LIMIT = 2 ** 10;

/** A stack of slot indices in an `Int32Array` that doubles when full, so a push on the release path allocates nothing. */
const createStack = (capacity: number) => {
  let store = new Int32Array(Math.max(capacity, 4));
  let length = 0;

  return {
    /** Forgets every index. */
    clear: () => {
      length = 0;
    },
    /** How many indices are held. */
    count: () => length,
    /** Takes the last index pushed, or `-1` when empty. */
    pop: () => {
      if (length === 0) {
        return -1;
      }

      length -= 1;

      return store[length] ?? -1;
    },
    /** Puts an index on top; the store doubles when full (a rare growth, not a per-release allocation). */
    push: (index: number) => {
      if (length === store.length) {
        const bigger = new Int32Array(store.length * 2);

        bigger.set(store);
        store = bigger;
      }

      store[length] = index;
      length += 1;
    }
  };
};

/**
 * Makes a pool. `acquire` and `release` belong on the action path, not in a per-frame routine; the pool belongs to the
 * scope that outlives its objects (the scene), which calls `dispose`.
 */
// spec: docs/specs/game/engine/pools.md#the-object-pool
export const createPool = <T>(options: PoolOptions<T>): Pool<T> => {
  const { create, dispose, log, name = 'pool', reset } = options;
  const size = options.size ?? 0;
  const maxRetained = options.maxRetained ?? Infinity;
  const objects: (T | undefined)[] = [];
  const generations: number[] = [];
  const outs: boolean[] = [];
  /** Slot indices holding an idle object; the last one is the most recently released. */
  const idleSlots = createStack(size);
  /** Slot indices with no object, free for a new one. */
  const vacantSlots = createStack(size);
  let held = 0;
  let grown = false;
  let disposed = false;

  /** Builds an object into a slot, taking a vacant one or adding one. */
  const build = (): number => {
    const object = create();
    const vacant = vacantSlots.pop();

    held += 1;

    if (vacant >= 0) {
      objects[vacant] = object;

      return vacant;
    }

    if (objects.length >= SLOT_LIMIT) {
      throw new RangeError(
        `pool ${name} has more than ${String(SLOT_LIMIT)} slots`
      );
    }

    objects.push(object);
    generations.push(1);
    outs.push(false);

    return objects.length - 1;
  };

  /** The object a slot holds; a slot asked for with none is a bug of the pool. */
  const objectAt = (index: number): T => {
    const object = objects[index];

    if (object === undefined) {
      throw new Error(`pool ${name}: slot ${String(index)} holds no object`);
    }

    return object;
  };

  /** A slot's generation (slots are only named once they exist). */
  const generationOf = (index: number) => generations[index] ?? 0;

  /** Frees a slot's object; the slot is left without one. */
  const free = (index: number) => {
    const object = objectAt(index);

    objects[index] = undefined;
    held -= 1;
    dispose(object);
  };

  for (let made = 0; made < size; made += 1) {
    idleSlots.push(build());
  }

  /** The slot a handle names when it is current, or `-1`. */
  const slotOf = (handle: PoolHandle) => {
    const index = handle & INDEX_MASK;
    const generation = handle >>> INDEX_BITS;

    return index < objects.length &&
      generationOf(index) === generation &&
      outs[index] === true
      ? index
      : -1;
  };

  /** Throws once the pool is disposed. */
  const refuseWhenDisposed = () => {
    if (disposed) {
      throw new Error(`pool ${name} is disposed`);
    }
  };

  return {
    /** Takes an idle object (the last released first) or builds one. */
    acquire: () => {
      refuseWhenDisposed();

      let index = idleSlots.pop();

      if (index < 0) {
        // A pool built past its expected peak says so once, with its size, so a wrong estimate shows.
        if (!grown && held >= size) {
          grown = true;
          log?.(`pool ${name} grew past its size ${String(size)}`);
        }

        index = build();
      }

      outs[index] = true;

      return (generationOf(index) << INDEX_BITS) | index;
    },
    /** Frees every object once. */
    dispose: () => {
      if (disposed) {
        return;
      }

      disposed = true;
      for (let index = 0; index < objects.length; index += 1) {
        if (objects[index] !== undefined) {
          free(index);
        }
      }

      idleSlots.clear();
      vacantSlots.clear();
    },
    /** The object of a current handle. */
    get: (handle) => {
      const index = disposed ? -1 : slotOf(handle);

      return index < 0 ? undefined : objects[index];
    },
    /** The idle count. */
    idle: () => idleSlots.count(),
    /** The out count. */
    out: () => held - idleSlots.count(),
    /** Gives an object back; its handle goes stale. */
    release: (handle) => {
      refuseWhenDisposed();

      const index = slotOf(handle);

      if (index < 0) {
        throw new Error(`pool ${name}: handle ${String(handle)} is not out`);
      }

      const next = generationOf(index) + 1;

      outs[index] = false;
      generations[index] = next;

      if (next >= GENERATION_LIMIT) {
        // The slot is retired: its generation would come round, so it is never used again.
        free(index);
      } else if (idleSlots.count() >= maxRetained) {
        free(index);
        vacantSlots.push(index);
      } else {
        // Kept: made as fresh as a built object now, once, so `acquire` hands it out as it is.
        reset(objectAt(index));
        idleSlots.push(index);
      }
    },
    /** The held count. */
    size: () => held
  };
};
