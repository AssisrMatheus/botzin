// The object pool (`object-pool.ts`): most recently released first, reset on release, handles with generations, aliasing,
// `maxRetained`, growth logged once, and a disposer that frees idle and out objects once.
import { describe, expect, test } from 'bun:test';

import { createPool } from './object-pool.ts';

type Thing = { id: number; resets: number };

/** A pool of things that records what happened to them. */
const setup = (options: { maxRetained?: number; size?: number } = {}) => {
  const made: Thing[] = [];
  const disposed: Thing[] = [];
  const logs: string[] = [];
  const pool = createPool<Thing>({
    /** Fake. */
    create: () => {
      const thing = { id: made.length, resets: 0 };

      made.push(thing);

      return thing;
    },
    /** Fake. */
    dispose: (thing) => {
      disposed.push(thing);
    },
    /** Fake. */
    log: (message) => {
      logs.push(message);
    },
    name: 'things',
    /** Fake. */
    reset: (thing) => {
      thing.resets += 1;
    },
    ...options
  });

  return { disposed, logs, made, pool };
};

// spec: docs/specs/game/engine/pools.md#the-object-pool
describe('acquire and release', () => {
  test('the most recently released object comes back first, and create runs only when none is idle', () => {
    const { made, pool } = setup();
    const a = pool.acquire();
    const b = pool.acquire();
    const c = pool.acquire();

    expect(made).toHaveLength(3);
    pool.release(a);
    pool.release(c);
    pool.release(b);

    const first = pool.get(pool.acquire());
    const second = pool.get(pool.acquire());

    expect(first).toBe(made[1]);
    expect(second).toBe(made[2]);
    expect(made).toHaveLength(3);
    pool.acquire();
    expect(made).toHaveLength(3);
    pool.acquire();
    expect(made).toHaveLength(4);
  });

  test('reset runs on release, once per release, and not again on acquire', () => {
    const { made, pool } = setup();
    const handle = pool.acquire();

    expect(made[0]?.resets).toBe(0);
    pool.release(handle);
    expect(made[0]?.resets).toBe(1);

    const again = pool.acquire();

    expect(pool.get(again)).toBe(made[0]);
    expect(made[0]?.resets).toBe(1);
    pool.release(again);
    expect(made[0]?.resets).toBe(2);
  });

  test('an object released beyond maxRetained is disposed, not reset and kept', () => {
    const { disposed, made, pool } = setup({ maxRetained: 1 });
    const a = pool.acquire();
    const b = pool.acquire();

    pool.release(a);
    pool.release(b);
    expect(made[0]?.resets).toBe(1);
    expect(made[1]?.resets).toBe(0);
    expect(disposed.map((thing) => thing.id)).toEqual([1]);
  });

  test('more idle objects than the first store holds keep their order', () => {
    const { made, pool } = setup();
    const handles = Array.from({ length: 9 }, () => pool.acquire());

    for (const handle of handles) {
      pool.release(handle);
    }

    expect(pool.idle()).toBe(9);
    for (let id = 8; id >= 0; id -= 1) {
      expect(pool.get(pool.acquire())).toBe(made[id]);
    }
  });

  test('a new object is not reset', () => {
    const { made, pool } = setup();

    pool.acquire();
    expect(made[0]?.resets).toBe(0);
  });

  test('an empty pool creates, never steals an object that is out', () => {
    const { pool } = setup({ size: 1 });
    const a = pool.acquire();
    const b = pool.acquire();

    expect(pool.get(a)).not.toBe(pool.get(b));
    expect(pool.out()).toBe(2);
  });

  test('size builds that many idle objects up front', () => {
    const { made, pool } = setup({ size: 3 });

    expect(made).toHaveLength(3);
    expect(pool.idle()).toBe(3);
    expect(pool.out()).toBe(0);
    expect(pool.size()).toBe(3);
  });
});

describe('handles', () => {
  test('a released handle is stale: it misses, and releasing it again throws', () => {
    const { pool } = setup();
    const handle = pool.acquire();

    expect(pool.get(handle)).toBeDefined();
    pool.release(handle);
    expect(pool.get(handle)).toBeUndefined();
    expect(() => {
      pool.release(handle);
    }).toThrow();
  });

  test('a handle kept after its slot was reused does not reach the new object, and releasing it throws', () => {
    const { pool } = setup();
    const old = pool.acquire();

    pool.release(old);

    const fresh = pool.acquire();

    expect(fresh).not.toBe(old);
    expect(pool.get(old)).toBeUndefined();
    expect(() => {
      pool.release(old);
    }).toThrow();
    expect(pool.get(fresh)).toBeDefined();
    pool.release(fresh);
  });

  test('a handle that names no slot, or an idle object, throws on release and misses on get', () => {
    const { pool } = setup({ size: 1 });

    expect(() => {
      pool.release(7);
    }).toThrow();
    expect(pool.get(7)).toBeUndefined();
    expect(pool.get(0)).toBeUndefined();
  });

  test('releasing the current handle of an idle object throws: the object is not out', () => {
    const { pool } = setup({ size: 1 });
    const handle = pool.acquire();

    pool.release(handle);

    const idleHandle = handle + 2 ** 20;

    expect(pool.get(idleHandle)).toBeUndefined();
    expect(() => {
      pool.release(idleHandle);
    }).toThrow();
    expect(pool.idle()).toBe(1);
  });

  test('a slot whose generation would come round is retired, its object disposed once', () => {
    const { disposed, made, pool } = setup();
    let handle = pool.acquire();

    for (let turn = 0; turn < 2 ** 10 - 2; turn += 1) {
      pool.release(handle);
      handle = pool.acquire();
    }

    expect(disposed).toHaveLength(0);
    pool.release(handle);
    expect(disposed.map((thing) => thing.id)).toEqual([0]);
    expect(pool.size()).toBe(0);
    expect(pool.get(pool.acquire())).toBe(made[1]);
  });
});

describe('maxRetained', () => {
  test('bounds the idle objects: one released beyond it is disposed, not kept', () => {
    const { disposed, made, pool } = setup({ maxRetained: 1 });
    const a = pool.acquire();
    const b = pool.acquire();
    const c = pool.acquire();

    pool.release(a);
    pool.release(b);
    pool.release(c);
    expect(pool.idle()).toBe(1);
    expect(pool.size()).toBe(1);
    expect(disposed.map((thing) => thing.id)).toEqual([1, 2]);
    expect(pool.get(pool.acquire())).toBe(made[0]);
  });

  test('bounds idle objects, not the ones in use', () => {
    const { disposed, pool } = setup({ maxRetained: 0 });

    pool.acquire();
    pool.acquire();
    pool.acquire();
    expect(pool.out()).toBe(3);
    expect(disposed).toHaveLength(0);
  });

  test('omitted keeps every released object', () => {
    const { disposed, pool } = setup();
    const handles = [pool.acquire(), pool.acquire(), pool.acquire()];

    for (const handle of handles) {
      pool.release(handle);
    }

    expect(pool.idle()).toBe(3);
    expect(disposed).toHaveLength(0);
  });

  test('a slot freed by a dispose is used again by the next object built', () => {
    const { made, pool } = setup({ maxRetained: 0 });
    const a = pool.acquire();

    pool.release(a);
    expect(pool.size()).toBe(0);

    const b = pool.acquire();

    expect(b % 2 ** 20).toBe(a % 2 ** 20);
    expect(b).not.toBe(a);
    expect(pool.get(b)).toBe(made[1]);
    expect(pool.get(a)).toBeUndefined();
  });
});

describe('growth', () => {
  test('is logged once per pool, with its size, when objects are built past the size given at create', () => {
    const { logs, pool } = setup({ size: 2 });

    pool.acquire();
    pool.acquire();
    expect(logs).toEqual([]);
    pool.acquire();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('things');
    expect(logs[0]).toContain('2');
    pool.acquire();
    pool.acquire();
    expect(logs).toHaveLength(1);
  });

  test('building again within the size, after a release freed an object, is not growth', () => {
    const { logs, pool } = setup({ maxRetained: 1, size: 2 });
    const a = pool.acquire();
    const b = pool.acquire();

    pool.release(a);
    pool.release(b);
    pool.acquire();
    pool.acquire();
    expect(logs).toEqual([]);
    pool.acquire();
    expect(logs).toHaveLength(1);
  });

  test('a pool that stays within its size logs nothing, even when it reuses objects', () => {
    const { logs, pool } = setup({ size: 1 });

    for (let turn = 0; turn < 5; turn += 1) {
      pool.release(pool.acquire());
    }

    expect(logs).toEqual([]);
  });
});

describe('dispose', () => {
  test('frees every idle and every out object exactly once', () => {
    const { disposed, made, pool } = setup();
    const a = pool.acquire();
    const b = pool.acquire();

    pool.acquire();
    pool.release(a);
    pool.release(b);
    pool.dispose();
    pool.dispose();
    expect(disposed).toHaveLength(3);
    expect(new Set(disposed)).toEqual(new Set(made));
  });

  test('refuses use afterwards: acquire and release throw, and no handle reaches an object', () => {
    const { pool } = setup();
    const out = pool.acquire();

    pool.dispose();
    expect(() => pool.acquire()).toThrow();
    expect(() => {
      pool.release(out);
    }).toThrow();
    expect(pool.get(out)).toBeUndefined();
  });

  test('a pool disposed with no object disposes nothing', () => {
    const { disposed, pool } = setup();

    pool.dispose();
    expect(disposed).toEqual([]);
  });
});
