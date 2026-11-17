import { describe, expect, test } from 'bun:test';

import { createDecodePool, decodeLimit } from './decode-pool.ts';

/** The error a promise rejects with, or undefined when it resolves. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error
  );

// spec: docs/specs/game/engine/asset-loading.md#the-asset-runtime
describe('createDecodePool', () => {
  test('the bound is hardwareConcurrency - 1, at least 1', () => {
    expect(decodeLimit(8)).toBe(7);
    expect(decodeLimit(1)).toBe(1);
    expect(decodeLimit(undefined)).toBe(1);
  });

  test('never runs more than its bound at once', async () => {
    const pool = createDecodePool(2);
    let peak = 0;
    /** Records the peak of running tasks. */
    const task = async () => {
      peak = Math.max(peak, pool.running());
      await Promise.resolve();

      return pool.running();
    };

    await Promise.all([
      pool.run(task),
      pool.run(task),
      pool.run(task),
      pool.run(task)
    ]);

    expect(peak).toBe(2);
    expect(pool.running()).toBe(0);
  });

  test('an aborted signal rejects without running the task', async () => {
    const pool = createDecodePool(1);
    const controller = new AbortController();
    let ran = false;

    controller.abort();
    expect(
      String(
        await failureOf(
          pool.run(() => {
            ran = true;

            return Promise.resolve();
          }, controller.signal)
        )
      )
    ).toContain('aborted');
    expect(ran).toBe(false);
  });
});
