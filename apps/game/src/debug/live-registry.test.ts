import { afterEach, describe, expect, test } from 'bun:test';

import { installLiveRegistry } from './live-registry.ts';

/** Does nothing: the stand-in for every browser function the registry wraps. */
const nothing = () => undefined;

/** Stands in for `requestAnimationFrame`: the handle is always 1. */
const one = () => 1;
/** Stands in for `setInterval`: the handle is always 7. */
const seven = () => 7;
/** Stands in for `setTimeout`: the handle is always 3. */
const three = () => 3;

/** A host with the members the registry patches, so the test leaves the real globals alone. */
const fakeHost = () => {
  /** A minimal event target. */
  class Target {
    /** Stands in for the browser's `addEventListener`. */
    addEventListener() {
      return undefined;
    }

    /** Stands in for the browser's `removeEventListener`. */
    removeEventListener() {
      return undefined;
    }
  }

  return {
    cancelAnimationFrame: nothing,
    clearInterval: nothing,
    clearTimeout: nothing,
    EventTarget: Target,
    requestAnimationFrame: one,
    setInterval: seven,
    setTimeout: three
  } as unknown as typeof globalThis;
};

describe('live registry', () => {
  let undo: (() => void) | undefined;

  afterEach(() => {
    undo?.();
    undo = undefined;
  });

  test('counts listeners, intervals and timeouts and drops them on removal', () => {
    const host = fakeHost();
    const registry = installLiveRegistry(host);

    undo = registry.uninstall;
    const target = new host.EventTarget();

    target.addEventListener('click', nothing);
    target.addEventListener('click', nothing);
    const interval = host.setInterval(nothing, 10);

    host.setTimeout(nothing, 10);
    expect(registry.counts()).toEqual({
      frames: 0,
      intervals: 1,
      listeners: 1,
      timeouts: 1
    });
    target.removeEventListener('click', nothing);
    host.clearInterval(interval);
    expect(registry.counts().listeners).toBe(0);
    expect(registry.counts().intervals).toBe(0);
  });

  test('bare window listener calls share the window receiver with explicit calls', () => {
    const host = fakeHost();
    const registry = installLiveRegistry(host);
    undo = registry.uninstall;
    const prototype = host.EventTarget.prototype;
    prototype.addEventListener.call(undefined, 'beforeunload', nothing);
    prototype.addEventListener.call(host, 'beforeunload', nothing);
    expect(registry.counts().listeners).toBe(1);
    prototype.removeEventListener.call(undefined, 'beforeunload', nothing);
    expect(registry.counts().listeners).toBe(0);
  });

  test('a listener with once or a signal is not tracked, and uninstall restores the originals', () => {
    const host = fakeHost();
    const before = host.setTimeout;
    const registry = installLiveRegistry(host);
    const target = new host.EventTarget();

    target.addEventListener('x', nothing, { once: true });
    expect(registry.counts().listeners).toBe(0);
    registry.uninstall();
    expect(host.setTimeout).toBe(before);
  });

  test('a second install on the same host returns the same registry', () => {
    const host = fakeHost();
    const registry = installLiveRegistry(host);

    undo = registry.uninstall;
    expect(installLiveRegistry(host)).toBe(registry);
  });
});
