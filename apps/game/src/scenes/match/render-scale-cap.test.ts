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
});

// The body (`renderer/match-engine.ts`) cannot be built in a unit test, so its three uses of the holder are pinned on
// its source until T-393 moves this wiring into the scene (T-385, Validation 2: mutants M01, M03, M04).
describe("the body's wiring of the render-scale cap", () => {
  /** The body's source text. */
  const body = () =>
    Bun.file(new URL('../../renderer/match-engine.ts', import.meta.url)).text();

  test('the cap is held on the scope disposer before the first applyViewport', async () => {
    const text = await body();
    const held = text.search(
      /holdRenderScaleCap\(\s*context\.viewport,\s*\(\) => presentation\.maxRenderDpr,\s*disposer\s*\)/u
    );
    const firstApply = text.search(/\n {2}applyViewport\(\);/u);

    expect(held).toBeGreaterThan(-1);
    expect(firstApply).toBeGreaterThan(held);
  });

  test('applyViewport re-applies the live cap first', async () => {
    expect(await body()).toMatch(
      /const applyViewport = \(\) => \{\s*renderScaleCap\.apply\(\);/u
    );
  });

  test('activate takes the size again', async () => {
    const text = await body();
    const start = text.indexOf('const activate = () => {');
    const end = text.indexOf('\n  };', start);

    expect(start).toBeGreaterThan(-1);
    expect(text.slice(start, end)).toMatch(/\n {4}applyViewport\(\);/u);
  });
});
