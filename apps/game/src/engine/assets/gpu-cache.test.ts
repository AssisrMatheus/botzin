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
  test('the generic engine cache does not depend on render-kit', async () => {
    const source = await Bun.file(
      new URL('./gpu-cache.ts', import.meta.url)
    ).text();
    const importsRenderKit =
      /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"](?:[^'"]*\/)?render-kit\//u;

    // The pattern sees every import form: named, dynamic and bare.
    for (const line of [
      "import { a } from '../../render-kit/x.ts';",
      "const m = await import('../render-kit/x.ts');",
      "import '../../render-kit/x.ts';"
    ])
      expect(importsRenderKit.test(line)).toBe(true);
    expect(importsRenderKit.test("import { a } from './y.ts';")).toBe(false);
    expect(source).not.toMatch(importsRenderKit);
  });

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

  // T-390: a synchronous cache hit takes a separate lease.
  test('a sync cache hit keeps the entry leased after one release and flush', () => {
    const cache = createGpuContentCache({ budgetBytes: 100 });
    const freed: string[] = [];
    const id = cache.idOf('shared');

    cache.acquire(id, builder('shared', 10, freed));
    cache.acquire(id, builder('shared', 10, freed));
    expect(cache.leases(id)).toBe(2);
    cache.release(id);
    cache.flush();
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

  test('callers of one id while it loads share one build, and each holds a lease', async () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });
    let builds = 0;
    /** A builder that resolves on a later tick, counting its runs. */
    const load = () => {
      builds += 1;

      return Promise.resolve().then(builder('a', 10, freed));
    };
    const [first, second] = await Promise.all([
      cache.acquireAsync(1, load),
      cache.acquireAsync(1, load)
    ]);

    expect(first).toBe('a');
    expect(second).toBe('a');
    expect(builds).toBe(1);
    expect(cache.leases(1)).toBe(2);
    expect(cache.bytes()).toBe(10);

    await cache.acquireAsync(1, load);
    cache.release(1);
    cache.release(1);
    cache.release(1);

    expect(builds).toBe(1);
    expect(cache.builds()).toBe(1);
    expect(cache.leases(1)).toBe(0);
    expect(cache.entries()).toBe(1);
    expect(freed).toEqual([]);
  });

  test('a load that is over budget when it lands evicts zero-lease entries, never the waiting callers', async () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 20 });

    cache.acquire(1, builder('old', 15, freed));
    cache.release(1);

    const both = await Promise.all([
      cache.acquireAsync(2, () => Promise.resolve(builder('new', 15, freed)())),
      cache.acquireAsync(2, () => Promise.resolve(builder('new', 15, freed)()))
    ]);

    expect(both).toEqual(['new', 'new']);
    expect(freed).toEqual(['old']);
    expect(cache.leases(2)).toBe(2);
  });

  test('a load that fails leaves no entry and no lease, and the next acquire builds again', async () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });

    const failure = await cache
      .acquireAsync(1, () => Promise.reject(new Error('no file')))
      .catch((error: unknown) => error);

    expect(failure).toEqual(new Error('no file'));
    expect(cache.entries()).toBe(0);
    expect(cache.leases(1)).toBe(0);

    await cache.acquireAsync(1, () =>
      Promise.resolve(builder('a', 10, freed)())
    );

    expect(cache.builds()).toBe(2);
    expect(cache.leases(1)).toBe(1);
  });

  test('a load that lands after dispose is freed at once and rejects', async () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });
    const pending = cache.acquireAsync(1, () =>
      Promise.resolve(builder('a', 10, freed)())
    );

    cache.dispose();

    const failure = await pending.catch((error: unknown) => error);

    expect(String(failure)).toContain('disposed');
    expect(freed).toEqual(['a']);
    expect(cache.entries()).toBe(0);
    expect(cache.bytes()).toBe(0);
  });

  test('builds counts the builders that ran, not the acquires', () => {
    const freed: string[] = [];
    const cache = createGpuContentCache({ budgetBytes: 100 });

    cache.acquire(1, builder('a', 10, freed));
    cache.acquire(1, builder('a', 10, freed));
    cache.acquire(2, builder('b', 10, freed));

    expect(cache.builds()).toBe(2);
  });
});
