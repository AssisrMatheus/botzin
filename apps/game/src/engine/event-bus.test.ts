import { describe, expect, test } from 'bun:test';

import { createEventBus } from './event-bus.ts';

type TestEvent =
  | { readonly cause: string; readonly type: 'scene:error' }
  | { readonly type: 'scene:ready' };

// spec: docs/specs/game/engine/scene-management.md#the-scene-event-bus
describe('createEventBus', () => {
  test('delivers each event to the listeners of its type, narrowed', () => {
    const bus = createEventBus<TestEvent>();
    const causes: string[] = [];
    let ready = 0;

    bus.on('scene:error', (event) => causes.push(event.cause));
    bus.on('scene:ready', () => (ready += 1));
    bus.emit({ cause: 'x', type: 'scene:error' });
    bus.emit({ type: 'scene:ready' });

    expect(causes).toEqual(['x']);
    expect(ready).toBe(1);
  });

  test('delivers from a stable snapshot of listeners', () => {
    const bus = createEventBus<TestEvent>();
    const seen: string[] = [];
    /** Removes listener b; assigned once b subscribes. */
    let offB: () => void = () => undefined;

    bus.on('scene:ready', () => {
      seen.push('a');
      offB();
      bus.on('scene:ready', () => seen.push('late'));
    });
    offB = bus.on('scene:ready', () => seen.push('b'));
    bus.emit({ type: 'scene:ready' });

    expect(seen).toEqual(['a', 'b']);

    seen.length = 0;
    bus.emit({ type: 'scene:ready' });

    expect(seen).toEqual(['a', 'late']);
  });

  test('dispose removes every listener and makes the bus inert', () => {
    const bus = createEventBus<TestEvent>();
    let calls = 0;

    bus.on('scene:ready', () => (calls += 1));
    bus.on('scene:error', () => (calls += 1));

    expect(bus.listenerCount()).toBe(2);

    bus.dispose();
    bus.emit({ type: 'scene:ready' });
    bus.on('scene:ready', () => (calls += 1));

    expect(bus.listenerCount()).toBe(0);
    expect(calls).toBe(0);
  });

  test('a widened event type does not typecheck', () => {
    // @ts-expect-error -- `{ type: string }` is not a closed union, so the bus is `never`.
    createEventBus<{ readonly type: string }>().emit({ type: 'any' });
  });
});
