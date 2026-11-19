/**
 * The zoom chords: Ctrl or Cmd with plus, minus or 0, and Ctrl with the wheel. By default the package leaves them to
 * the browser, as odinlite does (`hudLayout/hotkeys.ts:139` ignores every Ctrl or Meta chord): native zoom grows a
 * CSS-pixel UI by itself. A layer may opt in to turning them into multiplier steps instead (ADR 0035 option B, pending
 * the owner). Pure (T-408).
 */

/** The part of a keyboard event the zoom chords read. */
export type ZoomChord = {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly key: string;
  readonly metaKey: boolean;
};

/** Keys that zoom in, out and back, per the browsers' own bindings. */
const zoomKeys: Readonly<Partial<Record<string, -1 | 0 | 1>>> = {
  '0': 0,
  '+': 1,
  '-': -1,
  '=': 1,
  _: -1
};

// spec: docs/specs/ui/behaviours.md#browser-zoom
/** The multiplier step a key chord asks for (1 in, -1 out, 0 back to 1), or null when it is not a zoom chord. */
export const zoomStepOfKey = (chord: ZoomChord): -1 | 0 | 1 | null => {
  if (!(chord.ctrlKey || chord.metaKey) || chord.altKey) {
    return null;
  }

  return zoomKeys[chord.key] ?? null;
};

// spec: docs/specs/ui/behaviours.md#browser-zoom
/** The step a wheel turn asks for: Ctrl (a trackpad pinch arrives as Ctrl + wheel) up is in, down is out. */
export const zoomStepOfWheel = (
  deltaY: number,
  ctrlKey: boolean
): -1 | 1 | null => {
  if (!ctrlKey || deltaY === 0 || !Number.isFinite(deltaY)) {
    return null;
  }

  return deltaY < 0 ? 1 : -1;
};
