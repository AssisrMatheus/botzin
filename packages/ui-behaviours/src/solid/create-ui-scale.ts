/**
 * The thin Solid binding of the scale behaviour (T-408): it watches the stage, derives the effective scale from the
 * caller's base and the user multiplier, and returns the attributes for the scale layer. The listeners start in
 * `onSettled` and stop with the owner (`docs/best-practices/solidjs.md` "Ownership, disposal and lifecycle"); between
 * changes nothing runs.
 */

import { type Accessor, createMemo, createSignal, onSettled } from 'solid-js';

import { type ScaleRange, snapScale, uiScale } from '../scale/model.ts';
import { type StageMetrics, watchStage } from '../scale/source.ts';
import { scaleAttrs, type ScaleAttrs } from '../scale/style.ts';
import { zoomStepOfKey, zoomStepOfWheel } from '../scale/zoom.ts';

/** What {@link createUiScale} returns. */
export type UiScale = {
  /** The attributes to spread on the scale layer. */
  readonly attrs: Accessor<ScaleAttrs>;
  /** The stage's last metrics, or undefined before the first measurement. */
  readonly metrics: Accessor<StageMetrics | undefined>;
  /** The effective scale, or undefined before the first measurement (the layer stays hidden until then). */
  readonly scale: Accessor<number | undefined>;
};

/** What {@link createUiScale} needs. */
export type UiScaleOptions = {
  /** The base scale for the stage's metrics: omit for CSS-pixel UI (1); the Classic frame passes its fit (ADR 0035). */
  readonly base?: (metrics: StageMetrics) => number;
  /** The effective scale's bounds; defaults to `scaleRange`. */
  readonly range?: ScaleRange;
  /** CSS pixels of one layer unit to snap to whole device pixels (odinlite's `--ro-unit`); omit to leave unsnapped. */
  readonly snapUnit?: number;
  /** The element the scale layer fills, measured in CSS pixels. */
  readonly stage: () => HTMLElement | undefined;
  /** The user multiplier, already clamped: the seam a UI-scale setting drives. */
  readonly user: () => number;
  /**
   * Opt-in: take the zoom chords (Ctrl or Cmd with plus, minus, 0; Ctrl with the wheel) from the browser and hand
   * their step to the caller, which moves the multiplier. Off by default: native zoom is respected (ADR 0035).
   */
  readonly zoomKeys?: (step: -1 | 0 | 1) => void;
};

/** Takes the zoom chords from the window for the binding's life; returns the function that gives them back. */
const takeZoomChords = (
  view: Window,
  onStep: (step: -1 | 0 | 1) => void
): (() => void) => {
  /** Turns a zoom key chord into a step. */
  const onKey = (event: KeyboardEvent): void => {
    const step = zoomStepOfKey(event);

    if (step !== null) {
      event.preventDefault();
      onStep(step);
    }
  };
  /** Turns Ctrl + wheel (and a trackpad pinch) into a step. */
  const onWheel = (event: WheelEvent): void => {
    const step = zoomStepOfWheel(event.deltaY, event.ctrlKey);

    if (step !== null) {
      event.preventDefault();
      onStep(step);
    }
  };

  view.addEventListener('keydown', onKey, { capture: true });
  view.addEventListener('wheel', onWheel, { capture: true, passive: false });

  return () => {
    view.removeEventListener('keydown', onKey, { capture: true });
    view.removeEventListener('wheel', onWheel, { capture: true });
  };
};

// spec: docs/specs/ui/behaviours.md#the-solid-binding
/**
 * Watches the stage and derives the UI scale. The first measurement happens in `onSettled`, after the layer is in the
 * document and before the browser paints; until then `scale()` is undefined and the attributes carry no
 * `data-ui-scaled`, which `scale.css` keeps hidden, so the first painted frame is already at its scale.
 */
export const createUiScale = (options: UiScaleOptions): UiScale => {
  const [metrics, setMetrics] = createSignal<StageMetrics | undefined>(
    undefined
  );
  const scale = createMemo(() => {
    const measured = metrics();

    if (measured === undefined) {
      return undefined;
    }

    const effective = uiScale({
      base: options.base?.(measured) ?? 1,
      range: options.range,
      user: options.user()
    });

    return options.snapUnit === undefined
      ? effective
      : snapScale(effective, measured.dpr, options.snapUnit);
  });

  onSettled(() => {
    const stage = options.stage();

    if (stage === undefined) {
      return undefined;
    }

    const stopStage = watchStage(stage, (next) => {
      setMetrics(next);
    });
    const view = stage.ownerDocument.defaultView;
    const stopZoom =
      options.zoomKeys === undefined || view === null
        ? undefined
        : takeZoomChords(view, options.zoomKeys);

    return () => {
      stopStage();
      stopZoom?.();
    };
  });

  /** The scale layer's attributes for the current scale and multiplier. */
  const attrs = (): ScaleAttrs => scaleAttrs(scale(), options.user());

  return { attrs, metrics, scale };
};
