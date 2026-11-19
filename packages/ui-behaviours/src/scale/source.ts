/**
 * The DOM side of scaling (T-408): watching what a scale depends on, and reading the scale a layer actually has. Called
 * from component setup or handlers only; nothing touches the DOM at import time. Nothing runs between changes: no
 * frame callback, no polling.
 */

import { accumulatedScale } from './model.ts';

/** A stage's size in CSS pixels and the pixel ratio it is drawn at. */
export type StageMetrics = {
  readonly cssHeight: number;
  readonly cssWidth: number;
  readonly dpr: number;
};

// spec: docs/specs/ui/behaviours.md#the-scale-seam
/** Where a behaviour gets the scale from: screen pixels per layer unit, read when it needs it. */
export type UiScaleSource = () => number;

// spec: docs/specs/ui/behaviours.md#the-scale-seam
/**
 * The scale a layer actually has: its rendered width over its layout width, which counts every CSS `zoom` and
 * transform above and on it. The one reading every behaviour and the canvas HUD use (`readUiScale(layer)`), so no code
 * threads `--ui-scale` through. A layer with no layout width reads 1.
 */
export const readUiScale = (layer: HTMLElement): number =>
  accumulatedScale(layer.getBoundingClientRect().width, layer.offsetWidth);

/** Measures a stage now. */
export const measureStage = (stage: HTMLElement): StageMetrics => {
  const view = stage.ownerDocument.defaultView;

  return {
    cssHeight: stage.clientHeight,
    cssWidth: stage.clientWidth,
    dpr: view?.devicePixelRatio ?? 1
  };
};

// spec: docs/specs/ui/behaviours.md#watching-the-stage
/**
 * Calls `onChange` with the stage's metrics now and after every change of its size or of the pixel ratio: a
 * `ResizeObserver` on the stage (its callbacks run after layout and before paint, so a new scale never paints late),
 * the window's `resize`, a `(resolution: <dpr>dppx)` query re-armed at each ratio (browser zoom, moving to another
 * monitor) and the visual viewport's `resize` (pinch zoom, an on-screen keyboard). Equal metrics are not reported
 * twice. Returns the function that removes every listener.
 */
export const watchStage = (
  stage: HTMLElement,
  onChange: (metrics: StageMetrics) => void
): (() => void) => {
  const view = stage.ownerDocument.defaultView;
  let last: StageMetrics | undefined;
  /** Removes the current ratio listener; replaced each time the query is re-armed. */
  let stopRatio: () => void = () => undefined;

  /** Reports the metrics if they changed. */
  const report = (): void => {
    const next = measureStage(stage);

    if (
      last?.cssWidth !== next.cssWidth ||
      last.cssHeight !== next.cssHeight ||
      last.dpr !== next.dpr
    ) {
      last = next;
      onChange(next);
    }
  };

  /** Arms a one-shot query on the current ratio; a `resolution` query matches one value only. */
  const watchRatio = (): void => {
    if (view === null || typeof view.matchMedia !== 'function') {
      return;
    }

    const query = view.matchMedia(
      `(resolution: ${String(view.devicePixelRatio)}dppx)`
    );
    /** Reports, then watches the new ratio. */
    const onRatio = (): void => {
      report();
      watchRatio();
    };

    query.addEventListener('change', onRatio, { once: true });
    /** Removes the listener just added. */
    stopRatio = () => {
      query.removeEventListener('change', onRatio);
    };
  };

  const observer =
    typeof ResizeObserver === 'function' ? new ResizeObserver(report) : null;

  report();
  watchRatio();
  observer?.observe(stage);
  view?.addEventListener('resize', report);
  view?.visualViewport?.addEventListener('resize', report);

  return () => {
    observer?.disconnect();
    view?.removeEventListener('resize', report);
    view?.visualViewport?.removeEventListener('resize', report);
    stopRatio();
  };
};
