/**
 * Reading a saved window layout as untrusted input (odinlite `hudLayout/layoutStorage.ts`, T-407). The document
 * crosses the boundary as `unknown`, is validated by hand and degraded per window: one malformed entry falls back to
 * its default instead of discarding the whole arrangement. The graph is validated too: a dangling or cyclic anchor
 * would hang layout. Where the document is stored (and under which key) is the app's I/O, not this package's.
 */

import { clampOffset } from '../anchor/clamp.ts';
import {
  type AnchorTarget,
  isAnchorSite,
  layerTarget,
  type Placement
} from '../anchor/model.ts';
import { isAcyclicTarget, parentIdOf } from '../anchor/tree.ts';
import { type WindowEntry, type WindowLayout } from './layout.ts';

// spec: docs/specs/ui/behaviours.md#persistence
/** The document version written today. A different version is discarded, never parsed. */
export const windowLayoutVersion = 1;

/** How a parsed document is brought back inside bounds. */
export type ParseOptions = {
  /** The layout to fall back on, per window and as a whole; its ids are the only ones kept. */
  readonly defaults: WindowLayout;
  /** Largest residual offset kept per axis, in the layer's units: a saved offset of 4000 is off screen. */
  readonly maxOffset: number;
};

/** The persisted document: the layout plus its version. */
export type WindowLayoutDocument = WindowLayout & {
  readonly version: typeof windowLayoutVersion;
};

/** Narrows to a plain object. */
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads a finite number pair. */
const readPair = (value: unknown): null | readonly [number, number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === 'number' &&
  typeof value[1] === 'number' &&
  Number.isFinite(value[0]) &&
  Number.isFinite(value[1])
    ? [value[0], value[1]]
    : null;

/** Reads an anchor target. */
const readTarget = (value: unknown): AnchorTarget | null => {
  if (!isObject(value)) {
    return null;
  }

  if (value.kind === 'layer') {
    return layerTarget;
  }

  return value.kind === 'element' &&
    typeof value.id === 'string' &&
    value.id !== ''
    ? { id: value.id, kind: 'element' }
    : null;
};

// spec: docs/specs/ui/behaviours.md#persistence
/** Reads one placement from untrusted data, its offset bounded by `maxOffset`; null when it is malformed. */
export const parsePlacement = (
  raw: unknown,
  maxOffset: number
): null | Placement => {
  if (!isObject(raw)) {
    return null;
  }

  const offset = readPair(raw.offset);
  const target = readTarget(raw.target);
  const { selfSite, targetSite } = raw;

  if (
    offset === null ||
    target === null ||
    !isAnchorSite(selfSite) ||
    !isAnchorSite(targetSite)
  ) {
    return null;
  }

  return {
    offset: clampOffset(offset, maxOffset),
    selfSite,
    target,
    targetSite
  };
};

/** Reads one window entry; each flag falls back on its own, the placement on the default's. */
const parseEntry = (
  raw: unknown,
  fallback: WindowEntry,
  maxOffset: number
): WindowEntry => {
  if (!isObject(raw)) {
    return fallback;
  }

  return {
    collapsed:
      typeof raw.collapsed === 'boolean' ? raw.collapsed : fallback.collapsed,
    locked: typeof raw.locked === 'boolean' ? raw.locked : fallback.locked,
    placement: parsePlacement(raw.placement, maxOffset) ?? fallback.placement
  };
};

/** Resets every entry whose anchor dangles or closes a cycle to its default placement. */
const repairGraph = (
  windows: Record<string, WindowEntry>,
  defaults: WindowLayout
): void => {
  for (const id of Object.keys(windows).sort()) {
    const entry = windows[id];
    const parentId = entry === undefined ? null : parentIdOf(entry.placement);

    if (entry === undefined || parentId === null) {
      continue;
    }

    if (
      windows[parentId] === undefined ||
      !isAcyclicTarget(windows, id, parentId)
    ) {
      const fallback = defaults.windows[id]?.placement;
      const fallbackParent =
        fallback === undefined ? null : parentIdOf(fallback);
      const fallbackSound =
        fallback !== undefined &&
        (fallbackParent === null ||
          (windows[fallbackParent] !== undefined &&
            isAcyclicTarget(windows, id, fallbackParent)));

      windows[id] = {
        ...entry,
        placement: fallbackSound
          ? fallback
          : {
              offset: [0, 0],
              selfSite: 'top-left',
              target: layerTarget,
              targetSite: 'top-left'
            }
      };
    }
  }
};

// spec: docs/specs/ui/behaviours.md#persistence
/**
 * Validates, repairs and bounds an untrusted layout document. A wrong version or shape gives the defaults; each
 * known window is read on its own; unknown ids are dropped; the stack keeps known ids once each.
 */
export const parseWindowLayout = (
  raw: unknown,
  { defaults, maxOffset }: ParseOptions
): WindowLayout => {
  if (
    !isObject(raw) ||
    raw.version !== windowLayoutVersion ||
    !isObject(raw.windows)
  ) {
    return defaults;
  }

  const saved = raw.windows;
  const windows: Record<string, WindowEntry> = {};

  for (const [id, fallback] of Object.entries(defaults.windows)) {
    if (fallback !== undefined) {
      windows[id] = parseEntry(saved[id], fallback, maxOffset);
    }
  }

  repairGraph(windows, defaults);

  const stackRaw = raw.stack;
  const stack = Array.isArray(stackRaw)
    ? [
        ...new Set(
          stackRaw.filter(
            (id): id is string =>
              typeof id === 'string' && windows[id] !== undefined
          )
        )
      ]
    : defaults.stack;

  return { stack, windows };
};

// spec: docs/specs/ui/behaviours.md#persistence
/** The document to store for a layout. */
export const serializeWindowLayout = (
  layout: WindowLayout
): WindowLayoutDocument => ({
  ...layout,
  version: windowLayoutVersion
});

// spec: docs/specs/ui/behaviours.md#the-scale-seam
/**
 * The hydration bound for a stage, in layer units: the stage's longer side (odinlite: `max(innerWidth, innerHeight)`)
 * divided by the UI scale, so a larger scale keeps the same share of the screen reachable.
 */
export const maxOffsetFor = (
  cssWidth: number,
  cssHeight: number,
  scale: number
): number =>
  Math.max(cssWidth, cssHeight, 0) /
  (Number.isFinite(scale) && scale > 0 ? scale : 1);
