/**
 * The thin Solid binding that wires one window frame to dragging and keyboard nudging (odinlite
 * `HudWindow/index.tsx`, ui-sdk `direct-manipulation/move.ts` and its Solid adapter, T-407). Everything that changes
 * during a drag stays out of Solid's state: the live offset is written straight to the frame as `translate`, the
 * preview and dragging marks as data attributes, and the placement is committed once, on release.
 */

import { onCleanup } from 'solid-js';

import { idleTracker, stepTracker } from '../anchor/hysteresis.ts';
import { type Placement } from '../anchor/model.ts';
import {
  type AnchorCandidate,
  resolveAnchor,
  resolveDefaults
} from '../anchor/resolve.ts';
import { descendantIdsOf } from '../anchor/tree.ts';
import { bindDrag } from '../drag/bind-drag.ts';
import {
  dragDeclarations,
  dragDelta,
  dragThreshold,
  movedRect
} from '../drag/delta.ts';
import { measureLayerRect } from '../drag/measure.ts';
import { readUiScale, type UiScaleSource } from '../scale/source.ts';
import { nudgeOf, nudgePlacement } from '../window/keyboard.ts';
import { type WindowLayout } from '../window/layout.ts';

/** The handlers to put on the window frame. */
export type WindowDragHandlers = {
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onPointerDown: (event: PointerEvent) => void;
};

/** What {@link createWindowDrag} needs from its container. */
export type WindowDragOptions = {
  /** Pairing-distance knobs; each defaults to `resolveDefaults`. */
  readonly dockThreshold?: number;
  readonly holdMoves?: number;
  /** The window's id: its `data-window` value and its key in the layout. */
  readonly id: string;
  readonly incumbentAdvantage?: number;
  /** The anchor layer: the frames' containing block and the target of layer placements. */
  readonly layer: () => HTMLElement | undefined;
  /** The committed layout: the window's placement and lock, and the anchor tree. */
  readonly layout: () => WindowLayout;
  /** Raise the window (a press always focuses, locked or not). */
  readonly onFocus: (id: string) => void;
  /** Commit a placement (the end of a drag, a nudge). The reducer still refuses a locked window or a cycle. */
  readonly onPlace: (id: string, placement: Placement) => void;
  /**
   * The scale seam: screen pixels per layer unit, read at the start of each drag. Defaults to `readUiScale(layer)`,
   * so a CSS `zoom` on the layer is handled without being passed in.
   */
  readonly scale?: UiScaleSource;
  readonly snapThreshold?: number;
};

/** Presses inside these stay with the control. */
const controls = 'a, button, input, select, textarea, [contenteditable]';

/** Measures every eligible target once, at the start of a gesture: the layer and the other open windows. */
const collectTargets = (
  layer: HTMLElement,
  id: string,
  layout: WindowLayout,
  scale: number
): readonly AnchorCandidate[] => {
  const descendants = descendantIdsOf(layout.windows, id);
  const layerRect = layer.getBoundingClientRect();
  const targets: AnchorCandidate[] = [
    {
      rect: {
        height: layerRect.height / scale,
        width: layerRect.width / scale,
        x: 0,
        y: 0
      },
      target: { kind: 'layer' }
    }
  ];

  for (const element of layer.querySelectorAll('[data-window]')) {
    const other = element.getAttribute('data-window');

    // Anchoring to a descendant deadlocks layout, so those never compete.
    if (
      other !== null &&
      other !== id &&
      !descendants.has(other) &&
      layout.stack.includes(other)
    ) {
      targets.push({
        rect: measureLayerRect(element, layer, scale),
        target: { id: other, kind: 'element' }
      });
    }
  }

  return targets;
};

// spec: docs/specs/ui/behaviours.md#the-solid-binding
/**
 * Wires a window frame: press its `[data-window-handle]` to drag (past a 3 px threshold, Escape cancels, Alt
 * suppresses snapping), Arrow and Shift+Arrow to nudge. Call it in the frame's component; the running gesture and its
 * listeners end with the owner.
 */
export const createWindowDrag = (
  options: WindowDragOptions
): WindowDragHandlers => {
  const { id } = options;
  let stop: (() => void) | undefined;
  let preview: Element | null = null;
  let frame: HTMLElement | null = null;

  /** Clears every transient trace of a gesture from the DOM. */
  const clear = (): void => {
    stop?.();
    stop = undefined;
    preview?.removeAttribute('data-anchor-preview');
    preview = null;

    if (frame !== null) {
      frame.removeAttribute('data-dragging');

      for (const [property] of dragDeclarations([0, 0])) {
        frame.style.removeProperty(property);
      }
    }

    frame = null;
  };

  onCleanup(clear);

  /** Moves the preview mark onto the element behind the winning candidate. */
  const showPreview = (layer: HTMLElement, placement: Placement): void => {
    const next =
      placement.target.kind === 'layer'
        ? layer
        : layer.querySelector(
            `[data-window="${CSS.escape(placement.target.id)}"]`
          );

    if (next !== preview) {
      preview?.removeAttribute('data-anchor-preview');
      next?.setAttribute('data-anchor-preview', '');
      preview = next;
    }
  };

  /** Starts a drag from the handle. */
  const onPointerDown = (event: PointerEvent): void => {
    const target = event.currentTarget;
    const layer = options.layer();
    const layout = options.layout();
    const entry = layout.windows[id];

    options.onFocus(id);

    if (
      !(target instanceof HTMLElement) ||
      layer === undefined ||
      entry === undefined
    ) {
      return;
    }

    target.focus({ preventScroll: true });

    // A locked window starts no gesture: a drag that runs and then snaps back reads as a bug, not a refusal.
    if (
      entry.locked ||
      event.button !== 0 ||
      !event.isPrimary ||
      !(event.target instanceof Element)
    ) {
      return;
    }

    const handle = event.target.closest('[data-window-handle]');

    if (
      handle === null ||
      !target.contains(handle) ||
      event.target.closest(controls) !== null
    ) {
      return;
    }

    clear();

    const scale = options.scale?.() ?? readUiScale(layer);
    const start = { x: event.clientX, y: event.clientY };
    const startRect = measureLayerRect(target, layer, scale);
    const targets = collectTargets(layer, id, layout, scale);
    const holdMoves = options.holdMoves ?? resolveDefaults.holdMoves;
    let tracker = idleTracker;
    let started = false;

    /** Resolves the placement for a pointer position. */
    const resolveAt = (
      x: number,
      y: number,
      altKey: boolean
    ): null | Placement =>
      resolveAnchor({
        allowSnap: !altKey,
        dockThreshold: options.dockThreshold,
        draggedRect: movedRect(startRect, dragDelta(start, { x, y }, scale)),
        incumbent: tracker.candidate ?? entry.placement,
        incumbentAdvantage: options.incumbentAdvantage,
        snapThreshold: options.snapThreshold,
        targets
      })?.placement ?? null;

    frame = target;
    stop = bindDrag(target, event, {
      cancelOnEscape: true,
      /** Commits the resolved placement once, unless the press never became a drag or was canceled. */
      onEnd: (end, canceled) => {
        const placement =
          started && !canceled
            ? resolveAt(end.clientX, end.clientY, end.altKey)
            : null;

        stop = undefined;
        clear();

        if (placement !== null) {
          options.onPlace(id, placement);
        }
      },
      /** Moves the frame with translate and previews the winning candidate. */
      onMove: (sample) => {
        for (const [property, value] of dragDeclarations(
          dragDelta(start, sample, scale)
        )) {
          target.style.setProperty(property, value);
        }

        const placement = resolveAt(sample.x, sample.y, sample.event.altKey);

        if (placement !== null) {
          const previous = tracker.candidate;

          tracker = stepTracker(tracker, placement, holdMoves);

          if (tracker.candidate !== previous && tracker.candidate !== null) {
            showPreview(layer, tracker.candidate);
          }
        }
      },
      /** Marks the frame as dragging once the press passes the threshold. */
      onStart: () => {
        started = true;
        target.setAttribute('data-dragging', '');

        return undefined;
      },
      threshold: dragThreshold
    });
  };

  /** Nudges the window when the frame itself has focus; presses aimed at a control inside it are left alone. */
  const onKeyDown = (event: KeyboardEvent): void => {
    const entry = options.layout().windows[id];

    if (
      event.target !== event.currentTarget ||
      entry === undefined ||
      entry.locked
    ) {
      return;
    }

    const delta = nudgeOf(event);

    if (delta !== null) {
      event.preventDefault();
      options.onPlace(id, nudgePlacement(entry.placement, delta));
    }
  };

  return { onKeyDown, onPointerDown };
};
