// spec: docs/specs/ui/touch.md#touch-only-detection
// Whether this device is touch-only: a phone or a tablet with no mouse, trackpad or pen. Only then does the shell load
// the touch layer (owner rule, 2026-11-27: desktop controls, input, UI and CSS stay unchanged). A hybrid laptop, a
// tablet with a trackpad or an iPad with a Magic Keyboard reports `any-pointer: fine` and keeps the desktop path. The
// rule never reads the user agent. The value starts false (the server's render and the first paint) and is read in the
// browser after the first settle; a `change` on any of the three media queries reads it again, so pairing a mouse
// mid-match unmounts the layer. While it is true the root element carries `data-touch-only`, the one scope every touch
// style sits under, and iOS's page pinch (`gesturestart`, `gesturechange`) is refused.
import {
  type Accessor,
  createContext,
  createSignal,
  getOwner,
  onSettled,
  useContext
} from 'solid-js';

import { browserOrientationLock, keepFullscreen } from './fullscreen.ts';

/** The media queries of the rule, in the order `isTouchOnly` reads them. */
export const TOUCH_QUERIES = {
  /** The primary pointer is coarse and cannot hover. */
  coarse: '(hover: none) and (pointer: coarse)',
  /** Any fine pointer (mouse, trackpad, pen) is present. */
  fine: '(any-pointer: fine)',
  /** Any pointer can hover. */
  hover: '(any-hover: hover)'
} as const;

/** The attribute on the root element while the device is touch-only. */
export const TOUCH_ONLY_ATTRIBUTE = 'data-touch-only';

/** What the rule reads from the browser; a test injects its own. */
export type TouchEnvironment = {
  /** Where the iOS page-pinch events are refused (`document`). */
  readonly events: EventTarget;
  /**
   * Starts keeping the page full screen while touch-only (`fullscreen.ts` `keepFullscreen`); returns the function that
   * stops it. A test leaves it out.
   */
  readonly keepFullscreen?: () => () => void;
  /** `window.matchMedia`. */
  readonly matchMedia: (query: string) => MediaQueryList;
  /** `navigator.maxTouchPoints`. */
  readonly maxTouchPoints: number;
  /** The element that carries `data-touch-only` (`document.documentElement`). */
  readonly root: Element;
};

/** The touch-only state of one page. */
export type TouchOnly = {
  /** Removes the listeners and, when no other user holds it, the root attribute. Safe to call twice. */
  readonly dispose: () => void;
  /**
   * Replaces the override (the `touch.force` lever): true or false wins over the media queries, undefined returns to
   * them.
   */
  readonly setOverride: (override: boolean | undefined) => void;
  /** Whether the touch layer should exist. False on the server and before the first settle. */
  readonly touchOnly: Accessor<boolean>;
};

/**
 * The rule of design section 2: a coarse primary pointer that cannot hover, no fine pointer, no hovering pointer, and
 * at least one touch point.
 * @param environment what the browser reports
 * @returns whether the device is touch-only
 */
export const isTouchOnly = (environment: TouchEnvironment): boolean =>
  environment.matchMedia(TOUCH_QUERIES.coarse).matches &&
  !environment.matchMedia(TOUCH_QUERIES.fine).matches &&
  !environment.matchMedia(TOUCH_QUERIES.hover).matches &&
  environment.maxTouchPoints > 0;

/** A media query that never matches: what a window without `matchMedia` (a test DOM) reports for every query. */
const NEVER: MediaQueryList = Object.assign(new EventTarget(), {
  /** Nothing to listen to. */
  addListener: () => undefined,
  matches: false,
  media: '',
  onchange: null,
  /** Nothing to stop. */
  removeListener: () => undefined
});

/**
 * The browser's environment, or undefined on the server. Where `matchMedia` is missing (a test DOM) every query
 * reports no match, so the device is not touch-only and only the URL override can turn the layer on.
 * @returns the environment
 */
export const browserEnvironment = (): TouchEnvironment | undefined =>
  typeof window === 'undefined' || typeof document === 'undefined'
    ? undefined
    : {
        events: document,
        /**
         * Keeps this page full screen while touch-only.
         * @returns the function that stops it
         */
        keepFullscreen: () =>
          keepFullscreen(document, browserOrientationLock()),
        matchMedia:
          typeof window.matchMedia === 'function'
            ? (query) => window.matchMedia(query)
            : () => NEVER,
        maxTouchPoints:
          typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints,
        root: document.documentElement
      };

/** How many touch-only states hold the attribute on a root (a page has one; a test may make several). */
const holders = new WeakMap<Element, number>();

/**
 * Takes or releases one hold on the root attribute.
 * @param root the root element
 * @param delta 1 to take, -1 to release
 */
const holdAttribute = (root: Element, delta: -1 | 1) => {
  const count = Math.max(0, (holders.get(root) ?? 0) + delta);
  holders.set(root, count);
  if (count > 0) root.setAttribute(TOUCH_ONLY_ATTRIBUTE, '');
  else root.removeAttribute(TOUCH_ONLY_ATTRIBUTE);
};

/**
 * Refuses iOS's page pinch (`gesturestart`, `gesturechange`) while touch-only.
 * @param event the gesture event
 */
const refuseGesture = (event: Event) => {
  event.preventDefault();
};

/**
 * Creates the touch-only state. Inside a component it reads the browser after the first settle and disposes with the
 * owner; outside one (a test, a script) it reads at once and the caller disposes it.
 * @param override `?touch=1` (true) or `?touch=0` (false) from the page's URL; undefined reads the device
 * @param environment the browser's environment; the real one by default
 * @returns the state
 */
export const createTouchOnly = (
  override?: boolean,
  environment?: () => TouchEnvironment | undefined
): TouchOnly => {
  const [touchOnly, setTouchOnly] = createSignal(false);
  let forced = override;
  let started: TouchEnvironment | undefined;
  let holding = false;
  let disposed = false;
  const lists: MediaQueryList[] = [];
  let stopFullscreen: (() => void) | undefined;

  /** Reads the rule (or the override) again and moves the attribute and the gesture guard with it. */
  const update = () => {
    const env = started;
    if (env === undefined || disposed) return;
    const next = forced ?? isTouchOnly(env);
    if (next !== holding) {
      holding = next;
      holdAttribute(env.root, next ? 1 : -1);
      if (next) {
        env.events.addEventListener('gesturestart', refuseGesture);
        env.events.addEventListener('gesturechange', refuseGesture);
        // spec: docs/specs/ui/touch.md#fullscreen
        stopFullscreen = env.keepFullscreen?.();
      } else {
        env.events.removeEventListener('gesturestart', refuseGesture);
        env.events.removeEventListener('gesturechange', refuseGesture);
        stopFullscreen?.();
        stopFullscreen = undefined;
      }
    }
    setTouchOnly(next);
  };

  /** Starts reading the browser once. */
  const start = () => {
    if (started !== undefined || disposed) return;
    const env = (environment ?? browserEnvironment)();
    if (env === undefined) return;
    started = env;
    for (const query of Object.values(TOUCH_QUERIES)) {
      const list = env.matchMedia(query);
      list.addEventListener('change', update);
      lists.push(list);
    }
    update();
  };

  /** Stops listening and releases the attribute. */
  const dispose = () => {
    if (disposed) return;
    for (const list of lists) list.removeEventListener('change', update);
    lists.length = 0;
    const env = started;
    if (env !== undefined && holding) {
      holding = false;
      holdAttribute(env.root, -1);
      env.events.removeEventListener('gesturestart', refuseGesture);
      env.events.removeEventListener('gesturechange', refuseGesture);
      stopFullscreen?.();
      stopFullscreen = undefined;
    }
    disposed = true;
  };

  if (getOwner() === null) {
    start();
  } else {
    onSettled(() => {
      start();
      return dispose;
    });
  }

  return {
    dispose,
    /** Replaces the override and reads again. */
    setOverride: (next) => {
      forced = next;
      update();
    },
    touchOnly
  };
};

/** The page's one touch-only state, provided by the page island so the menu and the match share it. */
export const TouchOnlyContext = createContext<null | TouchOnly>(null);

/**
 * The page's touch-only accessor: the shared state when the page provides one, else a state of this owner's own (a
 * test, a story, the match page without the island).
 * @param override the URL override, for the fallback state
 * @returns whether the touch layer should exist
 */
export const useTouchOnly = (override?: boolean): Accessor<boolean> =>
  (useContext(TouchOnlyContext) ?? createTouchOnly(override)).touchOnly;
