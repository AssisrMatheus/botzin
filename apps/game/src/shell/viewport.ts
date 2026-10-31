// Measures the game area in CSS and device pixels and publishes it on the bus. The canvas is outside every CSS
// `zoom`, so `devicePixelRatio` is exact for it and the device size is `round(css x devicePixelRatio)`. The
// `device-pixel-content-box` is not used: Chrome with an emulated pixel ratio (the browser test) reports the
// physical screen's box, not the emulated one (docs/specs/game/shell.md, "Canvas sizing").
import type { GameBus, Viewport } from './game-bus.ts';

/** Backing pixels for a CSS length at a pixel ratio; the fallback when the browser reports no device box. */
export const deviceLength = (css: number, dpr: number) =>
  Math.max(1, Math.round(css * dpr));

/** Builds a viewport from a CSS size and a pixel ratio. */
export const makeViewport = (
  cssWidth: number,
  cssHeight: number,
  dpr: number
) =>
  ({
    cssHeight,
    cssWidth,
    deviceHeight: deviceLength(cssHeight, dpr),
    deviceWidth: deviceLength(cssWidth, dpr),
    dpr
  }) satisfies Viewport;

/**
 * Watches an element and publishes its viewport. Resize and a pixel-ratio change (zoom, moving between
 * monitors) both re-measure. Returns the function that stops watching.
 */
export const trackViewport = (element: HTMLElement, bus: GameBus) => {
  /** Publishes the element's current size at the current pixel ratio. */
  const publish = () => {
    bus.dispatch({
      type: 'viewport/set',
      viewport: makeViewport(
        element.clientWidth,
        element.clientHeight,
        window.devicePixelRatio
      )
    });
  };
  const observer = new ResizeObserver(publish);
  /** Removes the ratio listener; replaced each time the listener is re-armed. */
  let stopRatio: () => void = () => undefined;

  /** Re-arms a one-shot query on the current ratio, because a `resolution` query only matches one value. */
  const watchRatio = () => {
    const query = matchMedia(
      `(resolution: ${String(window.devicePixelRatio)}dppx)`
    );
    /** Re-measures, then watches the new ratio. */
    const onChange = () => {
      publish();
      watchRatio();
    };

    query.addEventListener('change', onChange, { once: true });
    /** Removes the listener just added. */
    stopRatio = () => {
      query.removeEventListener('change', onChange);
    };
  };

  publish();
  watchRatio();
  window.addEventListener('resize', publish);

  observer.observe(element);

  return () => {
    observer.disconnect();
    window.removeEventListener('resize', publish);
    stopRatio();
  };
};
