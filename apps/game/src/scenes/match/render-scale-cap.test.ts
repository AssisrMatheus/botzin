// The match's render-scale cap holder (T-385): the restore is registered at creation, once.
// spec: docs/specs/game/engine/engine-and-scene.md#viewport
import { describe, expect, test } from 'bun:test';

import type { GameBus, Viewport } from '../../shell/game-bus.ts';

import { createDisposer } from '../../engine/disposer.ts';
import { createViewport } from '../../engine/viewport.ts';
import { holdRenderScaleCap } from './render-scale-cap.ts';

const SIZE: Viewport = {
  cssHeight: 540,
  cssWidth: 960,
  deviceHeight: 1080,
  deviceWidth: 1920,
  dpr: 2
};

/** A real engine viewport over a one-state bus, and the sizes its renderer was given. */
const make = () => {
  const sizes: string[] = [];
  const bus = {
    /** The measured size. */
    getState: () => ({ viewport: SIZE }),
    /** Nothing changes in these tests. */
    subscribe: () => () => undefined
  } as unknown as GameBus;
  const viewport = createViewport({
    bus,
    renderer: {
      /** Records the size. */
      setSize: (width: number, height: number) => {
        sizes.push(`${String(width)}x${String(height)}`);
      }
    }
  });

  return { sizes, viewport };
};

describe('holdRenderScaleCap', () => {
  test('a body created and disposed without activating leaves the viewport uncapped', () => {
    const log: string[] = [];
    const disposer = createDisposer();

    holdRenderScaleCap(
      {
        /** Logs the cap and the restore. */
        setRenderScaleCap: (cap) => {
          log.push(`cap ${String(cap)}`);

          return () => {
            log.push('restored');
          };
        }
      },
      () => 1.5,
      disposer
    );
    expect(log).toEqual(['cap 1.5']);
    disposer.dispose();

    expect(log).toEqual(['cap 1.5', 'restored']);
  });

  test('registers one restore, however many times the cap is applied', () => {
    const { viewport } = make();
    const disposer = createDisposer();
    const held = holdRenderScaleCap(viewport, () => 1, disposer);

    held.apply();
    held.apply();

    expect(disposer.size()).toBe(1);
  });

  test('apply reads the cap at its current value', () => {
    const { sizes, viewport } = make();
    let cap = 1.75;
    const held = holdRenderScaleCap(viewport, () => cap, createDisposer());

    cap = 1;
    sizes.length = 0;
    held.apply();

    expect(sizes).toEqual(['960x540']);
  });

  test('apply sizes the renderer at the cap again', () => {
    const { sizes, viewport } = make();
    const held = holdRenderScaleCap(viewport, () => 1.75, createDisposer());

    sizes.length = 0;
    held.apply();

    expect(sizes).toEqual(['1680x945']);
  });

  test("the warm-up's render size: with the cap held before it the renderer is sized at the cap, held after it at the device size", () => {
    const before = make();

    holdRenderScaleCap(before.viewport, () => 1.75, createDisposer());
    const after = make();

    // `after`: the warm-up draws now, the cap is held only at `activate`.
    expect(before.sizes.at(-1)).toBe('1680x945');
    expect(after.sizes).toEqual([]);
    after.viewport.setRenderScaleCap(Number.POSITIVE_INFINITY);
    expect(after.sizes.at(-1)).toBe('1920x1080');
  });
});
