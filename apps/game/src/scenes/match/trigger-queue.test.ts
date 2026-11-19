import { describe, expect, test } from 'bun:test';

import { createTriggerQueue } from './trigger-queue.ts';

// spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
describe('trigger queue', () => {
  test('drains copied fields in FIFO order once', () => {
    const seen: number[][] = [];
    const queue = createTriggerQueue(
      2,
      () => undefined,
      (slot) => {
        seen.push([
          slot.kind,
          slot.index,
          slot.x,
          slot.y,
          slot.z,
          slot.a,
          slot.b,
          slot.c
        ]);
      }
    );
    queue.push(1, 2, 3, 4, 5, 6, 7, 8);
    queue.push(9, 8, 7, 6, 5, 4, 3, 2);
    expect(queue.size()).toBe(2);
    queue.drain();
    queue.drain();
    expect(seen).toEqual([
      [1, 2, 3, 4, 5, 6, 7, 8],
      [9, 8, 7, 6, 5, 4, 3, 2]
    ]);
    expect(queue.size()).toBe(0);
  });

  test('drops overflow, logs once and rejects writes after disposal', () => {
    let logs = 0;
    const seen: number[] = [];
    const queue = createTriggerQueue(
      1,
      () => {
        logs += 1;
      },
      (slot) => {
        seen.push(slot.kind);
      }
    );
    queue.push(1, 0, 0, 0, 0, 0, 0, 0);
    queue.push(2, 0, 0, 0, 0, 0, 0, 0);
    queue.push(3, 0, 0, 0, 0, 0, 0, 0);
    expect(queue.dropped()).toBe(2);
    expect(logs).toBe(1);
    queue.drain();
    expect(seen).toEqual([1]);
    queue.push(4, 0, 0, 0, 0, 0, 0, 0);
    queue.dispose();
    queue.push(5, 0, 0, 0, 0, 0, 0, 0);
    queue.drain();
    expect(seen).toEqual([1]);
  });

  test('slots are written in place: every drain hands over the same reused records', () => {
    const seen = new Set<object>();
    const queue = createTriggerQueue(
      2,
      () => undefined,
      (slot) => {
        seen.add(slot);
      }
    );
    for (let round = 0; round < 3; round += 1) {
      queue.push(1, 0, 0, 0, 0, 0, 0, 0);
      queue.push(2, 0, 0, 0, 0, 0, 0, 0);
      queue.drain();
    }
    expect(seen.size).toBe(2);
  });

  test('a full queue is unchanged by the dropped trigger and keeps accepting after a drain', () => {
    const seen: number[] = [];
    const queue = createTriggerQueue(
      2,
      () => undefined,
      (slot) => {
        seen.push(slot.kind);
      }
    );
    queue.push(1, 0, 0, 0, 0, 0, 0, 0);
    queue.push(2, 0, 0, 0, 0, 0, 0, 0);
    queue.push(3, 0, 0, 0, 0, 0, 0, 0);
    expect(queue.size()).toBe(2);
    queue.drain();
    queue.push(4, 0, 0, 0, 0, 0, 0, 0);
    queue.drain();
    expect(seen).toEqual([1, 2, 4]);
  });

  test('a trigger written while the queue is disposed is dropped, never started', () => {
    const seen: number[] = [];
    const queue = createTriggerQueue(
      2,
      () => undefined,
      (slot) => {
        seen.push(slot.kind);
      }
    );
    queue.push(1, 0, 0, 0, 0, 0, 0, 0);
    queue.dispose();
    queue.push(2, 0, 0, 0, 0, 0, 0, 0);
    queue.drain();
    expect(seen).toEqual([]);
  });
});
