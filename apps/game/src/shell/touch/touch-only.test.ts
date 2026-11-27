// spec: docs/specs/ui/touch.md#touch-only-detection
import { describe, expect, test } from 'bun:test';
import { flush } from 'solid-js';

import {
  browserEnvironment,
  createTouchOnly,
  isTouchOnly,
  TOUCH_ONLY_ATTRIBUTE,
  TOUCH_QUERIES,
  type TouchEnvironment
} from './touch-only.ts';

/** A media query list whose `matches` a test flips; `change` listeners are kept so the flip can be announced. */
class FakeList extends EventTarget {
  /** Whether the query matches. */
  matches: boolean;
  /** The query text. */
  readonly media: string;

  /**
   * Creates the list.
   * @param media the query
   * @param matches whether it starts matching
   */
  constructor(media: string, matches: boolean) {
    super();
    this.media = media;
    this.matches = matches;
  }

  /**
   * Flips the match and fires `change`.
   * @param matches the new value
   */
  flip(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event('change'));
  }
}

/** A root element stand-in that records its attributes. */
class FakeRoot {
  readonly attributes = new Map<string, string>();

  /**
   * Whether the attribute is present.
   * @param name the attribute
   * @returns whether it is present
   */
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }

  /**
   * Removes the attribute.
   * @param name the attribute
   */
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  /**
   * Sets the attribute.
   * @param name the attribute
   * @param value its value
   */
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}

/**
 * An environment for one device.
 * @param device what the device reports
 * @param device.coarse a coarse primary pointer without hover
 * @param device.fine any fine pointer
 * @param device.hover any hovering pointer
 * @param device.points touch points
 * @returns the environment, its lists and its root
 */
const device = (device: {
  coarse: boolean;
  fine: boolean;
  hover: boolean;
  points: number;
}) => {
  const lists = {
    [TOUCH_QUERIES.coarse]: new FakeList(TOUCH_QUERIES.coarse, device.coarse),
    [TOUCH_QUERIES.fine]: new FakeList(TOUCH_QUERIES.fine, device.fine),
    [TOUCH_QUERIES.hover]: new FakeList(TOUCH_QUERIES.hover, device.hover)
  };
  const root = new FakeRoot();
  const events = new EventTarget();
  const environment: TouchEnvironment = {
    events,
    /** Reads one of the fake lists. */
    matchMedia: (query) =>
      lists[query as keyof typeof lists] as unknown as MediaQueryList,
    maxTouchPoints: device.points,
    root: root as unknown as Element
  };
  return { environment, events, lists, root };
};

const PHONE = { coarse: true, fine: false, hover: false, points: 5 };

describe('touch-only rule (design section 2; check 4)', () => {
  test('true only for a coarse non-hover pointer, no fine pointer, no hover and touch points', () => {
    expect(isTouchOnly(device(PHONE).environment)).toBe(true);
    // Mutation 3: a hybrid with a fine pointer keeps the desktop path.
    expect(isTouchOnly(device({ ...PHONE, fine: true }).environment)).toBe(
      false
    );
    expect(isTouchOnly(device({ ...PHONE, hover: true }).environment)).toBe(
      false
    );
    expect(isTouchOnly(device({ ...PHONE, coarse: false }).environment)).toBe(
      false
    );
    expect(isTouchOnly(device({ ...PHONE, points: 0 }).environment)).toBe(
      false
    );
    // A desktop: fine pointer, hover, no touch.
    expect(
      isTouchOnly(
        device({ coarse: false, fine: true, hover: true, points: 0 })
          .environment
      )
    ).toBe(false);
  });

  test('a change event flips it, and the root attribute follows', () => {
    const phone = device(PHONE);
    const state = createTouchOnly(undefined, () => phone.environment);
    flush();
    expect(state.touchOnly()).toBe(true);
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(true);
    // A mouse is paired mid-session.
    phone.lists[TOUCH_QUERIES.fine].flip(true);
    flush();
    expect(state.touchOnly()).toBe(false);
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
    phone.lists[TOUCH_QUERIES.fine].flip(false);
    flush();
    expect(state.touchOnly()).toBe(true);
    state.dispose();
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
    // After disposal a change no longer reaches it.
    phone.lists[TOUCH_QUERIES.fine].flip(true);
    phone.lists[TOUCH_QUERIES.fine].flip(false);
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
  });

  test('the override wins both ways; setOverride(undefined) returns to the device', () => {
    const desktop = device({
      coarse: false,
      fine: true,
      hover: true,
      points: 0
    });
    const forced = createTouchOnly(true, () => desktop.environment);
    flush();
    expect(forced.touchOnly()).toBe(true);
    expect(desktop.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(true);
    forced.setOverride(undefined);
    flush();
    expect(forced.touchOnly()).toBe(false);
    forced.dispose();
    const phone = device(PHONE);
    const off = createTouchOnly(false, () => phone.environment);
    flush();
    expect(off.touchOnly()).toBe(false);
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
    off.dispose();
  });

  test('without a browser it stays false and touches nothing (server render)', () => {
    const state = createTouchOnly(undefined, () => undefined);
    flush();
    expect(state.touchOnly()).toBe(false);
    state.dispose();
  });

  test('two holders share the root attribute: it stays until the last one goes', () => {
    const phone = device(PHONE);
    const first = createTouchOnly(undefined, () => phone.environment);
    const second = createTouchOnly(undefined, () => phone.environment);
    first.dispose();
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(true);
    second.dispose();
    expect(phone.root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
  });

  test('the page pinch (iOS gesturestart) is refused only while touch-only', () => {
    const phone = device(PHONE);
    const state = createTouchOnly(undefined, () => phone.environment);
    const pinch = new Event('gesturestart', { cancelable: true });
    phone.events.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
    state.dispose();
    const after = new Event('gesturestart', { cancelable: true });
    phone.events.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  test('a window without matchMedia (a test DOM) is not touch-only, does not throw, and the override still works', () => {
    const saved = globalThis.window;
    const savedDocument = globalThis.document;
    const root = new FakeRoot();
    Object.assign(globalThis, {
      document: Object.assign(new EventTarget(), { documentElement: root }),
      window: {}
    });
    try {
      const environment = browserEnvironment();
      expect(environment?.matchMedia(TOUCH_QUERIES.coarse).matches).toBe(false);
      const state = createTouchOnly();
      flush();
      expect(state.touchOnly()).toBe(false);
      state.dispose();
      const forced = createTouchOnly(true);
      flush();
      expect(forced.touchOnly()).toBe(true);
      expect(root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(true);
      forced.dispose();
      expect(root.hasAttribute(TOUCH_ONLY_ATTRIBUTE)).toBe(false);
    } finally {
      Object.assign(globalThis, { document: savedDocument, window: saved });
    }
  });
});
