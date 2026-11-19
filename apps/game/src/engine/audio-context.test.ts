// The engine's one audio context: no context before a gesture, exactly one on the first, closed only by the engine.
// spec: docs/specs/game/engine/audio.md#engine
import { describe, expect, test } from 'bun:test';

import { createAudioContextSource } from './audio-context.ts';

/** A target that counts its gesture listeners, and a factory that counts the contexts it made. */
const harness = () => {
  const target = new EventTarget();
  const listeners = { added: 0, removed: 0 };
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  const made: { closed: number; resumed: number }[] = [];

  /** Test double: counts the listeners added. */
  target.addEventListener = (...args: Parameters<typeof add>) => {
    listeners.added += 1;
    add(...args);
  };
  /** Test double: counts the listeners removed. */
  target.removeEventListener = (...args: Parameters<typeof remove>) => {
    listeners.removed += 1;
    remove(...args);
  };

  const source = createAudioContextSource({
    /** Test double: a context that records `resume` and `close`. */
    createContext: () => {
      const record = { closed: 0, resumed: 0 };

      made.push(record);

      return {
        /** Test double. */
        close: () => {
          record.closed += 1;

          return Promise.resolve();
        },
        /** Test double. */
        resume: () => {
          record.resumed += 1;

          return Promise.resolve();
        }
      } as unknown as AudioContext;
    },
    target
  });

  return { listeners, made, source, target };
};

describe('createAudioContextSource', () => {
  test('no context exists before a keydown or pointerdown; the first of either creates exactly one and resumes it', () => {
    const { made, source, target } = harness();

    expect(source.context()).toBeUndefined();
    target.dispatchEvent(new Event('mousemove'));
    expect(made).toHaveLength(0);

    target.dispatchEvent(new Event('pointerdown'));
    expect(made).toHaveLength(1);
    expect(made[0]?.resumed).toBe(1);
    expect(source.context()).toBeDefined();

    target.dispatchEvent(new Event('keydown'));
    target.dispatchEvent(new Event('pointerdown'));
    expect(made).toHaveLength(1);
  });

  test('a keydown alone also creates it', () => {
    const { made, target } = harness();

    target.dispatchEvent(new Event('keydown'));
    expect(made).toHaveLength(1);
  });

  test('a gesture heard again before its listener is gone makes no second context', () => {
    const { made, target } = harness();

    /** Test double: a target that keeps delivering after `removeEventListener`. */
    target.removeEventListener = () => undefined;
    target.dispatchEvent(new Event('keydown'));
    target.dispatchEvent(new Event('keydown'));
    expect(made).toHaveLength(1);
  });

  test('the gesture listeners are removed once the context exists', () => {
    const { listeners, target } = harness();

    expect(listeners).toEqual({ added: 2, removed: 0 });
    target.dispatchEvent(new Event('keydown'));
    expect(listeners).toEqual({ added: 2, removed: 2 });
  });

  test('a scene asking before the gesture is told at it; one asking after is told at once; an unsubscribed one is not told', () => {
    const { source, target } = harness();
    const told: string[] = [];

    source.onContext(() => told.push('early'));

    const stop = source.onContext(() => told.push('stopped'));

    stop();
    target.dispatchEvent(new Event('keydown'));
    source.onContext(() => told.push('late'));
    expect(told).toEqual(['early', 'late']);
  });

  test('one context serves two scenes in a row: both get the same context, and neither one leaving closes it', () => {
    const { made, source, target } = harness();
    const seen: AudioContext[] = [];

    target.dispatchEvent(new Event('keydown'));

    const firstScene = source.onContext((audio) => seen.push(audio));

    firstScene();

    source.onContext((audio) => seen.push(audio));
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    expect(made).toHaveLength(1);
    expect(made[0]?.closed).toBe(0);
  });

  test('the engine disposal closes the context once, and a later gesture makes none', () => {
    const { made, source, target } = harness();

    target.dispatchEvent(new Event('keydown'));
    source.dispose();
    source.dispose();
    expect(made[0]?.closed).toBe(1);
    target.dispatchEvent(new Event('keydown'));
    expect(made).toHaveLength(1);
  });

  // T-387
  test('a scene subscribing after engine disposal is not called even when a context existed', () => {
    const { source, target } = harness();
    target.dispatchEvent(new Event('keydown'));
    source.dispose();
    let calls = 0;
    source.onContext(() => {
      calls += 1;
    });
    expect(calls).toBe(0);
  });

  test('disposed before any gesture, it never creates a context and stops listening', () => {
    const { listeners, made, source, target } = harness();

    source.dispose();
    target.dispatchEvent(new Event('keydown'));
    expect(made).toHaveLength(0);
    expect(listeners.removed).toBe(2);
  });
});
