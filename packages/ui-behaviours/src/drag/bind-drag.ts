/**
 * Follows one pointer from a press until it lifts (ui-sdk `drag-and-drop/pointer.ts` `bindDrag`, odinlite
 * `HudWindow/index.tsx`, T-407). Framework-neutral: it takes the element and the press, and returns the cleanup.
 * Nothing runs while no drag is in progress; during one, moves are coalesced to one per animation frame.
 */

import { isDrag } from './delta.ts';

/** What {@link bindDrag} reports, and when. */
export type BindDragOptions = {
  /** Ends the gesture as canceled when Escape is pressed after it started, and stops that press there. */
  readonly cancelOnEscape?: boolean;
  /** The pointer lifted (`canceled` false), or the browser, Escape or a cleanup took it (`canceled` true). */
  readonly onEnd: (event: PointerEvent, canceled: boolean) => void;
  /** At most once per frame, with the latest position. A pending move runs before `onEnd`. */
  readonly onMove: (sample: DragSample) => void;
  /** Runs once, on the first move past the threshold. Return `false` to let the press go. */
  readonly onStart?: (event: PointerEvent) => boolean | undefined;
  /** CSS pixels the pointer must travel on either axis before moves are reported. Defaults to 0. */
  readonly threshold?: number;
};

/** Where the pointer is, in client (screen) pixels. The same object every report: read it, do not keep it. */
export type DragSample = { event: PointerEvent; x: number; y: number };

/** Stops one click from reaching anything: the click a drag's release would send to what it ended on. */
const swallowNextClick = (doc: Document): void => {
  const view = doc.defaultView;
  /** Stops the click. */
  const stop = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  doc.addEventListener('click', stop, { capture: true, once: true });
  // A release with no click after it must not eat a later, unrelated click.
  view?.setTimeout(() => {
    doc.removeEventListener('click', stop, { capture: true });
  }, 0);
};

// spec: docs/specs/ui/behaviours.md#dragging
/**
 * Follows the pointer that pressed `el` until it lifts. Takes pointer capture (after the threshold, so a press that
 * lifts first stays a click) and also listens on the document, so the gesture survives leaving the element, leaving
 * the window and losing capture to a DOM move. A release after a real drag swallows the click it sends. Returns a
 * cleanup that ends the gesture without calling `onEnd`; call it when the owner is disposed.
 */
export const bindDrag = (
  el: HTMLElement,
  down: PointerEvent,
  options: BindDragOptions
): (() => void) => {
  const doc = el.ownerDocument;
  const view = doc.defaultView;
  const { pointerId } = down;
  const threshold = options.threshold ?? 0;
  const sample: DragSample = { event: down, x: down.clientX, y: down.clientY };
  let frame = 0;
  let pending = false;
  let started = threshold === 0 && options.onStart === undefined;
  let dragged = false;

  /** Takes pointer capture; a synthetic press has no active pointer to capture. */
  const capture = (): void => {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Nothing to capture.
    }
  };

  /** Reports the latest pending move. */
  const flush = (): void => {
    frame = 0;

    if (pending) {
      pending = false;
      options.onMove(sample);
    }
  };

  /** Removes every listener, the pending frame and the capture. */
  const stop = (): void => {
    if (frame !== 0) {
      view?.cancelAnimationFrame(frame);
      frame = 0;
    }

    doc.removeEventListener('pointermove', onMove);
    doc.removeEventListener('pointerup', onUp);
    doc.removeEventListener('pointercancel', onCancel);
    doc.removeEventListener('keydown', onEscape, true);

    if (el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  };

  /** Ends the gesture: last move first, then cleanup, then `onEnd`. */
  const end = (event: PointerEvent, canceled: boolean): void => {
    flush();
    stop();
    options.onEnd(event, canceled);
  };

  /** Tracks one move of the followed pointer. */
  function onMove(event: PointerEvent): void {
    if (event.pointerId !== pointerId) {
      return;
    }

    // A mouse released outside a frame that missed its pointerup.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      end(event, false);

      return;
    }

    const dx = event.clientX - down.clientX;
    const dy = event.clientY - down.clientY;

    if (!started) {
      if (threshold > 0 && !isDrag(dx, dy, threshold)) {
        return;
      }

      started = true;

      if (options.onStart?.(event) === false) {
        stop();

        return;
      }

      capture();

      if (options.cancelOnEscape === true) {
        doc.addEventListener('keydown', onEscape, true);
      }
    }

    dragged ||= isDrag(dx, dy);
    sample.event = event;
    sample.x = event.clientX;
    sample.y = event.clientY;
    pending = true;

    if (view === null) {
      flush();
    } else if (frame === 0) {
      frame = view.requestAnimationFrame(flush);
    }
  }

  /** Ends the gesture when the followed pointer lifts. */
  function onUp(event: PointerEvent): void {
    if (event.pointerId === pointerId) {
      if (dragged) {
        swallowNextClick(doc);
      }

      end(event, false);
    }
  }

  /** Ends the gesture as canceled when the browser takes the pointer. */
  function onCancel(event: PointerEvent): void {
    if (event.pointerId === pointerId) {
      end(event, true);
    }
  }

  /** Ends the gesture as canceled on Escape, and keeps that press from reaching anything else. */
  function onEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    end(sample.event, true);
  }

  if (started) {
    capture();
  }

  doc.addEventListener('pointermove', onMove);
  doc.addEventListener('pointerup', onUp);
  doc.addEventListener('pointercancel', onCancel);

  if (started && options.cancelOnEscape === true) {
    doc.addEventListener('keydown', onEscape, true);
  }

  return stop;
};
