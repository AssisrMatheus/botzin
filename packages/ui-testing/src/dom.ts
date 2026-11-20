// spec: docs/specs/ui/testing.md#the-dom
// The test DOM: one jsdom window whose DOM globals become the process's globals, the way a browser page sees them.
// Bun already defines some names a page also has (`Event`, `EventTarget`, `AbortController`, `navigator`, …); those
// are replaced by jsdom's, because jsdom checks that an event it dispatches, or a `signal` passed to
// `addEventListener`, is its own class. The JavaScript built-ins, timers, `URL`, `TextEncoder`, `crypto` and
// `performance` stay Bun's. Then the gaps every framework renderer leaves in jsdom are filled, as ui-sdk's testing
// reference lists them ("jsdom": popovers, `getAnimations`, `scrollIntoView`, `checkVisibility`, `getClientRects`,
// `elementFromPoint`, `ResizeObserver`).
import { type DOMWindow, JSDOM } from 'jsdom';

/** The window's DOM names Bun also defines, which must be jsdom's for jsdom to accept the objects tests create. */
const REPLACED = new Set([
  'AbortController',
  'AbortSignal',
  'Blob',
  'CloseEvent',
  'CustomEvent',
  'DOMException',
  'ErrorEvent',
  'Event',
  'EventTarget',
  'File',
  'FormData',
  'MessageEvent',
  'navigator',
  'self'
]);

/** The page URL tests run at. */
const URL_OF_PAGE = 'http://localhost/';

/**
 * Creates the jsdom window and puts its DOM on the globals.
 * @param size the viewport's width and height in CSS pixels
 * @param size.height the viewport's height
 * @param size.width the viewport's width
 * @returns the window
 */
export const registerDom = (size: {
  readonly height: number;
  readonly width: number;
}): Window => {
  const dom = new JSDOM(
    '<!doctype html><html lang="en"><head></head><body></body></html>',
    {
      pretendToBeVisual: true,
      url: URL_OF_PAGE
    }
  );
  const window = dom.window as unknown as Record<string, unknown> & Window;
  const scope = globalThis as unknown as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(window)) {
    if (key.startsWith('_') || (key in scope && !REPLACED.has(key))) continue;
    Object.defineProperty(scope, key, {
      configurable: true,
      enumerable: true,
      /**
       * Reads the window's value each time, so a test that replaces it on `window` sees it on the globals too.
       * @returns the window's value
       */
      get: () => window[key],
      /**
       * Writes through to the window.
       * @param value the new value
       */
      set: (value: unknown) => {
        window[key] = value;
      }
    });
  }
  Object.defineProperty(scope, 'window', { configurable: true, value: window });
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: size.width
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: size.height
  });
  fillGaps(dom.window);
  return window;
};

/**
 * Fills the gaps framework renderers leave in jsdom (ui-sdk's testing reference, "jsdom"). Assigned, not `??=`: jsdom
 * has some of them without the parts that matter.
 * @param window the jsdom window
 */
const fillGaps = (window: DOMWindow): void => {
  const { document, Element, HTMLElement } = window;
  HTMLElement.prototype.showPopover = nothing;
  HTMLElement.prototype.hidePopover = nothing;
  Element.prototype.getAnimations = noAnimations;
  Element.prototype.scrollIntoView = nothing;
  Element.prototype.checkVisibility = visible;
  Element.prototype.getClientRects = noRects;
  document.elementFromPoint = noElement;
  document.elementsFromPoint = noElements;
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver =
    StillObserver;
  document.head.append(
    Object.assign(document.createElement('style'), {
      textContent: '[popover] { display: block !important }'
    })
  );
};

/** A `ResizeObserver` that never reports: the test DOM has no layout, so nothing resizes. */
class StillObserver {
  /** Stops observing; nothing was observed. */
  disconnect(): void {
    return undefined;
  }
  /** Observes nothing. */
  observe(): void {
    return undefined;
  }
  /** Stops observing one element; nothing was observed. */
  unobserve(): void {
    return undefined;
  }
}

/**
 * No animation runs on an element (the tween clock models `Element.animate` on its own, `time.ts`).
 * @returns an empty list
 */
function noAnimations(): Animation[] {
  return [];
}

/**
 * No element at any point: the test DOM lays nothing out.
 * @returns null
 */
function noElement(): null {
  return null;
}

/**
 * No elements at any point: the test DOM lays nothing out.
 * @returns an empty list
 */
function noElements(): Element[] {
  return [];
}

/**
 * No layout boxes: the test DOM lays nothing out.
 * @returns an empty list
 */
function noRects(): DOMRectList {
  return [] as unknown as DOMRectList;
}

/** Does nothing: the test DOM has no top layer and no scrolling. */
function nothing(): void {
  return undefined;
}

/**
 * Every element counts as visible: the test DOM has no layout to hide one.
 * @returns true
 */
function visible(): boolean {
  return true;
}
