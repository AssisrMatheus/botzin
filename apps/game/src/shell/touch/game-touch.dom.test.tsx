// spec: docs/specs/ui/touch.md#touch-only-detection
// Design section 9, checks 5 and 6 at the composition root: a desktop device (or `?touch=0`) gets no touch layer and no
// `data-touch-only` on the root element (owner rule: desktop unchanged); `?touch=1` mounts the layer. The engine's boot
// fails in the test DOM (no WebGPU) and becomes a status on the bus; the layer does not depend on it.
import { render } from '@botzin/ui-testing/render';
import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { readPageParams } from '../../pages/_page-params.ts';
import { Game } from '../Game.tsx';
import { TOUCH_ONLY_ATTRIBUTE } from './touch-only.ts';

const originalResizeObserver = globalThis.ResizeObserver;
const originalMatchMedia = globalThis.matchMedia;

/** A resize observer that observes nothing (the test DOM has none). */
class StillResizeObserver {
  /** Nothing to stop. */
  disconnect() {
    // Nothing observed.
  }
  /** Nothing to observe. */
  observe() {
    // Nothing observed.
  }
  /** Nothing to stop. */
  unobserve() {
    // Nothing observed.
  }
}

/**
 * A desktop's media queries: a fine pointer that hovers.
 * @param query the query
 * @returns the list
 */
const desktopMedia = (query: string) =>
  ({
    /** No change ever comes. */
    addEventListener: () => undefined,
    matches: query === '(any-pointer: fine)' || query === '(any-hover: hover)',
    media: query,
    /** No change ever comes. */
    removeEventListener: () => undefined
  }) as unknown as MediaQueryList;

/** Installs the desktop's globals. */
const desktop = () => {
  globalThis.ResizeObserver = StillResizeObserver;
  globalThis.matchMedia = desktopMedia;
  window.matchMedia = desktopMedia;
};

/**
 * Waits for the lazy layer chunk and the first settle.
 * @returns after a few macrotasks
 */
const settle = async () => {
  for (let step = 0; step < 5; step += 1)
    await new Promise((done) => setTimeout(done, 0));
};

// The layer's chunk loads its own modules (the recogniser, the layout, the tuning), which the desktop page never loads.
// Loaded once here, the lazy import resolves within `settle`'s few macrotasks, so an absence below means the layer was
// never asked for, not that its chunk was still loading.
beforeAll(async () => {
  await import('./TouchLayerContainer.tsx');
});

afterEach(() => {
  globalThis.ResizeObserver = originalResizeObserver;
  globalThis.matchMedia = originalMatchMedia;
  window.matchMedia = originalMatchMedia;
});

describe('Game and the touch layer', () => {
  test('a desktop match has no touch layer and no data-touch-only (mutation 3)', async () => {
    desktop();
    const view = render(() => (
      <Game url={readPageParams({ hash: '', search: '?match' })} />
    ));
    await settle();
    expect(view.container.querySelector('[data-touch-layer]')).toBeNull();
    expect(document.documentElement.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(
      false
    );
    view.unmount();
  });

  test('?touch=0 keeps it off; ?touch=1 mounts it and marks the root', async () => {
    desktop();
    const off = render(() => (
      <Game url={readPageParams({ hash: '', search: '?match&touch=0' })} />
    ));
    await settle();
    expect(off.container.querySelector('[data-touch-layer]')).toBeNull();
    off.unmount();
    const on = render(() => (
      <Game url={readPageParams({ hash: '', search: '?match&touch=1' })} />
    ));
    await settle();
    expect(on.container.querySelector('[data-touch-layer]')).not.toBeNull();
    expect(document.documentElement.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(
      true
    );
    on.unmount();
    expect(document.documentElement.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(
      false
    );
  });
});
