// The engine's viewport: the renderer's size, the render-scale cap, the subscribers (T-385, owner Q10 of T-370).
import { describe, expect, test } from 'bun:test';

import type { GameBus, Viewport } from '../shell/game-bus.ts';

import { devicePreferences, writePreferences } from './device-preferences.ts';
import { createViewport } from './viewport.ts';

const SIZE: Viewport = {
  cssHeight: 540,
  cssWidth: 960,
  deviceHeight: 1080,
  deviceWidth: 1920,
  dpr: 2
};

/** A bus whose viewport a test sets, and a renderer that records every size it is given. */
const harness = () => {
  let viewport: Viewport = {
    cssHeight: 0,
    cssWidth: 0,
    deviceHeight: 0,
    deviceWidth: 0,
    dpr: 1
  };
  const listeners = new Set<() => void>();
  const sizes: string[] = [];
  const bus = {
    /** The state the module reads. */
    getState: () => ({ viewport }),
    /** Keeps the listener, so a test sees it removed. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    }
  } as unknown as GameBus;
  const renderer = {
    /** Records the size. */
    setSize: (width: number, height: number, updateStyle: boolean) => {
      sizes.push(
        [
          String(width),
          'x',
          String(height),
          ' style=',
          String(updateStyle)
        ].join('')
      );
    }
  };

  return {
    /** The shell measured a new size. */
    change: (next: Viewport) => {
      viewport = next;

      for (const listener of [...listeners]) {
        listener();
      }
    },
    listeners,
    module: createViewport({ bus, renderer }),
    sizes
  };
};

describe('createViewport', () => {
  test('applies a measured size to the renderer once per change, before it notifies', () => {
    const { change, module, sizes } = harness();
    const seen: string[][] = [];

    module.subscribe(() => {
      seen.push([...sizes]);
    });
    change(SIZE);

    expect(sizes).toEqual(['1920x1080 style=false']);
    expect(seen).toEqual([['1920x1080 style=false']]);
    expect(module.current()).toBe(SIZE);
    expect(module.renderWidth()).toBe(1920);
  });

  test('a bus change that left the viewport the same does nothing', () => {
    const { change, listeners, module, sizes } = harness();
    let calls = 0;

    module.subscribe(() => {
      calls += 1;
    });
    change(SIZE);
    for (const listener of listeners) listener();

    expect(sizes).toHaveLength(1);
    expect(calls).toBe(1);
  });

  test('a size not measured yet is neither applied nor announced', () => {
    const { change, module, sizes } = harness();
    let calls = 0;

    module.subscribe(() => {
      calls += 1;
    });
    change({ ...SIZE, deviceHeight: 0, deviceWidth: 0 });

    expect(sizes).toEqual([]);
    expect(calls).toBe(0);
    expect(module.current().deviceWidth).toBe(0);
  });

  test('the render-scale cap scales the backing store by min(1, cap / dpr), rounded, and notifies nobody', () => {
    const { change, module, sizes } = harness();
    let calls = 0;

    change(SIZE);
    module.subscribe(() => {
      calls += 1;
    });
    sizes.length = 0;
    module.setRenderScaleCap(1.75);

    expect(sizes).toEqual(['1680x945 style=false']);
    expect(module.renderWidth()).toBe(1680);
    expect(calls).toBe(0);

    module.setRenderScaleCap(4);

    expect(sizes.at(-1)).toBe('1920x1080 style=false');
  });

  test('a size that does not divide evenly is rounded to the nearest pixel, up or down', () => {
    // 1921 * 0.875 = 1680.875 and 1081 * 0.875 = 945.875 round up; 1085 * 0.875 = 949.375 rounds down.
    const { change, module, sizes } = harness();

    module.setRenderScaleCap(1.75);
    change({ ...SIZE, deviceHeight: 1081, deviceWidth: 1921 });
    change({ ...SIZE, deviceHeight: 1085, deviceWidth: 1921 });

    expect(sizes).toEqual(['1681x946 style=false', '1681x949 style=false']);
    expect(module.renderWidth()).toBe(1681);
  });

  test('a measured width with no height yet is neither applied nor announced', () => {
    const { change, module, sizes } = harness();
    let calls = 0;

    module.subscribe(() => {
      calls += 1;
    });
    change({ ...SIZE, deviceHeight: 0 });

    expect(sizes).toEqual([]);
    expect(calls).toBe(0);
  });

  test('the cap holds for later changes, and the function it returns takes it away', () => {
    const { change, module, sizes } = harness();
    const release = module.setRenderScaleCap(1);

    change(SIZE);
    expect(sizes.at(-1)).toBe('960x540 style=false');

    release();
    change({ ...SIZE, deviceHeight: 1000, deviceWidth: 2000 });
    expect(sizes.at(-1)).toBe('2000x1000 style=false');
  });

  test('an unsubscribed listener is not called, and one that unsubscribes mid-delivery does not hide the next', () => {
    const { change, module } = harness();
    const calls: string[] = [];
    const stopFirst = module.subscribe(() => {
      calls.push('first');
      stopFirst();
    });

    module.subscribe(() => {
      calls.push('second');
    });
    change(SIZE);
    change({ ...SIZE, deviceWidth: 1000 });

    expect(calls).toEqual(['first', 'second', 'second']);
  });

  test('dispose leaves the bus and drops the subscribers; a second call does nothing', () => {
    const { change, listeners, module, sizes } = harness();
    let calls = 0;

    module.subscribe(() => {
      calls += 1;
    });
    expect(listeners.size).toBe(1);
    module.dispose();
    module.dispose();
    change(SIZE);

    expect(listeners.size).toBe(0);
    expect(sizes).toEqual([]);
    expect(calls).toBe(0);
  });
});

test('an applied browser resolution resizes the live view and respects a lower scene cap', () => {
  const { change, module, sizes } = harness();
  const prior = devicePreferences();
  try {
    change(SIZE);
    writePreferences({ resolution: 75 });
    expect(sizes.at(-1)).toBe('1440x810 style=false');
    module.setRenderScaleCap(1);
    expect(sizes.at(-1)).toBe('960x540 style=false');
  } finally {
    module.dispose();
    writePreferences(prior);
  }
});
