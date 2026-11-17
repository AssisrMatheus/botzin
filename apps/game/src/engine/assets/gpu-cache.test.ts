import { describe, expect, test } from 'bun:test';

import { createGpuContentCache } from './gpu-cache.ts';

/** A builder for a value of `bytes` that records its disposal. */
const builder = (name: string, bytes: number, freed: string[]) => () => ({
  bytes,
  /** Records the disposal. */
  dispose: () => freed.push(name),
  value: name
});

// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe('createGpuContentCache', () => {
  test('maps a content hash to one small integer id', () => {
    const cache = createGpuContentCache({ budgetBytes: 100 });

    expect(cache.idOf('aa')).toBe(cache.idOf('aa'));
    expect(cache.idOf('bb')).not.toBe(cache.idOf('aa'));
  });

  test('builds once and keeps zero-lease entries across releases', () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });
    let builds = 0;
    /** Counts builds of one value. */
    const build = () => {
      builds += 1;

      return builder('a', 10, freed)();
    };

    cache.acquire(1, build);
    cache.acquire(1, build);
    cache.release(1);
    cache.release(1);
    cache.release(1);

    expect(builds).toBe(1);
    expect(cache.leases(1)).toBe(0);
    expect(cache.entries()).toBe(1);
    expect(freed).toEqual([]);
  });

  test('over budget, evicts zero-lease entries oldest release first and never a leased one', () => {
    const freed: string[] = [];
    const warnings: string[] = [];
    const cache = createGpuContentCache({
      budgetBytes: 30,
      /** Records the over-budget diagnostic. */ warn: (message) =>
        warnings.push(message)
    });

    cache.acquire(1, builder('a', 10, freed));
    cache.acquire(2, builder('b', 10, freed));
    cache.acquire(3, builder('c', 10, freed));
    cache.release(2);
    cache.release(1);
    cache.acquire(4, builder('d', 10, freed));

    expect(freed).toEqual(['b']);

    cache.acquire(5, builder('e', 15, freed));

    expect(freed).toEqual(['b', 'a']);
    expect(cache.leases(3)).toBe(1);

    cache.acquire(6, builder('f', 50, freed));
    cache.acquire(7, builder('g', 50, freed));

    expect(warnings).toHaveLength(1);
    expect(freed).toEqual(['b', 'a']);
  });

  test('flush frees every zero-lease entry; dispose frees everything', () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });

    cache.acquire(1, builder('a', 10, freed));
    cache.acquire(2, builder('b', 10, freed));
    cache.release(1);
    cache.flush();

    expect(freed).toEqual(['a']);
    expect(cache.bytes()).toBe(10);

    cache.dispose();

    expect(freed).toEqual(['a', 'b']);
    expect(cache.entries()).toBe(0);
  });
});
