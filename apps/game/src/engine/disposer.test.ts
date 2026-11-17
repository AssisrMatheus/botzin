import { describe, expect, test } from 'bun:test';

import { createDisposer, DisposeError } from './disposer.ts';

// spec: docs/specs/game/engine/engine-and-scene.md#disposal
describe('createDisposer', () => {
  test('runs teardowns last registered first', () => {
    const disposer = createDisposer();
    const order: number[] = [];

    disposer.add(() => order.push(1));
    disposer.add(() => order.push(2));
    disposer.add(() => order.push(3));
    disposer.dispose();

    expect(order).toEqual([3, 2, 1]);
    expect(disposer.size()).toBe(0);
  });

  test('is idempotent', () => {
    const disposer = createDisposer();
    let calls = 0;

    disposer.add(() => (calls += 1));
    disposer.dispose();
    disposer.dispose();

    expect(calls).toBe(1);
    expect(disposer.isDisposed()).toBe(true);
  });

  test('runs a teardown added after dispose at once', () => {
    const disposer = createDisposer();
    let calls = 0;

    disposer.dispose();

    const remove = disposer.add(() => (calls += 1));

    expect(calls).toBe(1);

    remove();

    expect(calls).toBe(1);
  });

  test('an early removal runs that teardown once and keeps it out of dispose', () => {
    const disposer = createDisposer();
    const order: string[] = [];

    disposer.add(() => order.push('a'));

    const removeB = disposer.add(() => order.push('b'));

    disposer.add(() => order.push('c'));
    removeB();
    removeB();

    expect(order).toEqual(['b']);
    expect(disposer.size()).toBe(2);

    disposer.dispose();

    expect(order).toEqual(['b', 'c', 'a']);
  });

  test('a stale remover never reaches an entry added after the list emptied', () => {
    const disposer = createDisposer();
    const order: string[] = [];
    const removeA = disposer.add(() => order.push('a'));

    removeA();
    disposer.add(() => order.push('b'));
    removeA();

    expect(order).toEqual(['a']);
    expect(disposer.size()).toBe(1);

    disposer.dispose();

    expect(order).toEqual(['a', 'b']);
  });

  test('runs every teardown even when some throw, then rethrows', () => {
    const one = createDisposer();
    let ran = 0;

    one.add(() => (ran += 1));
    one.add(() => {
      throw new Error('first');
    });

    expect(() => {
      one.dispose();
    }).toThrow('first');
    expect(ran).toBe(1);

    const two = createDisposer();

    two.add(() => {
      throw new Error('a');
    });
    two.add(() => {
      throw new Error('b');
    });

    expect(() => {
      two.dispose();
    }).toThrow(DisposeError);
  });
});
