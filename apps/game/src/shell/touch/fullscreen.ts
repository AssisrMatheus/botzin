// spec: docs/specs/ui/touch.md#fullscreen
// A touch-only device plays full screen (owner, 2026-11-28). A browser grants fullscreen only inside a user gesture, so
// the page cannot enter it on load: the first finger lifted anywhere asks for it, and every later lift asks again
// whenever the page is not full screen (the player left it with a system gesture). Once full screen, a phone is held in
// landscape where the browser allows the lock. iPhone browsers have no fullscreen for a page (WebKit grants it to video
// only), so nothing happens there; the web app installed to the home screen opens full screen from its manifest
// (`pwa/build/integration.ts`, `display: fullscreen`).

/** The part of `document` the keeper reads; a test injects its own. */
export type FullscreenDocument = EventTarget & {
  readonly documentElement: Element & {
    readonly requestFullscreen?: (options?: FullscreenOptions) => Promise<void>;
    readonly webkitRequestFullscreen?: () => void;
  };
  readonly fullscreenElement?: Element | null;
  readonly webkitFullscreenElement?: Element | null;
};

/** The orientation lock, where the browser has one (`screen.orientation.lock`). */
export type OrientationLock = (orientation: 'landscape') => Promise<void>;

/**
 * Whether the page is full screen.
 * @param doc the document
 * @returns true while an element is full screen
 */
const isFullscreen = (doc: FullscreenDocument) =>
  (doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null) !== null;

/**
 * Whether the browser can put the page full screen at all.
 * @param doc the document
 * @returns false on an iPhone browser and on a test DOM
 */
export const canFullscreen = (doc: FullscreenDocument) =>
  typeof doc.documentElement.requestFullscreen === 'function' ||
  typeof doc.documentElement.webkitRequestFullscreen === 'function';

/**
 * Asks for fullscreen on every finger lift while the page is not full screen, then locks landscape where allowed.
 * @param doc the document
 * @param lock the orientation lock, or undefined where the browser has none
 * @returns the function that stops it
 */
export const keepFullscreen = (
  doc: FullscreenDocument,
  lock: OrientationLock | undefined
): (() => void) => {
  if (!canFullscreen(doc)) return () => undefined;
  let pending = false;
  /**
   * A finger lifted: the user gesture fullscreen needs.
   * @param event the pointer event
   */
  const onUp = (event: Event) => {
    if (
      pending ||
      isFullscreen(doc) ||
      (event as PointerEvent).pointerType === 'mouse'
    )
      return;
    const root = doc.documentElement;
    if (typeof root.requestFullscreen === 'function') {
      pending = true;
      void root
        .requestFullscreen({ navigationUI: 'hide' })
        .then(() => lock?.('landscape'))
        .catch(() => undefined)
        .finally(() => {
          pending = false;
        });
    } else {
      root.webkitRequestFullscreen?.();
    }
  };
  doc.addEventListener('pointerup', onUp, { capture: true, passive: true });
  return () => {
    doc.removeEventListener('pointerup', onUp, { capture: true });
  };
};

/**
 * The browser's orientation lock, bound, or undefined where it has none (Safari, Firefox on desktop).
 * @returns the lock
 */
export const browserOrientationLock = (): OrientationLock | undefined => {
  if (typeof screen === 'undefined') return undefined;
  const orientation = screen.orientation as
    | (ScreenOrientation & { lock?: (orientation: string) => Promise<void> })
    | undefined;
  const lock = orientation?.lock;
  return typeof lock === 'function'
    ? (value) => lock.call(orientation, value)
    : undefined;
};
