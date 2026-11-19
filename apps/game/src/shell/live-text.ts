// The match panel's per-tick values (clock, power, tick) as cached text read from the bus's live values, not from the
// match object the bus rebuilds every tick (T-331, `docs/research/frame-stalls-allocation.md`). The panel renders the
// structure once; these fields subscribe to the live values, and a cached string that did not change leaves the DOM
// alone (the tick counter writes constant one-character strings into its digit spans).
import type { GameBus } from './game-bus.ts';

/** The panel values written live. */
export type LiveKey = 'clock' | 'power' | 'tick';

/** Where a live field reads its text and how it hears of a change. */
export type LiveText = {
  /** The text of one value now. Cached: the same string comes back while the number behind it has not moved. */
  readonly read: (key: LiveKey) => string;
  /** Calls `listener` after every bus change; returns the unsubscribe function. */
  readonly subscribe: (listener: () => void) => () => void;
  /** The tick counter as a number, `-1` outside a match: the digit spans read this (no string per tick). */
  readonly tick: () => number;
};

/** The text of the clock as seconds with one decimal, or a dash when the turn clock does not run. */
export const clockText = (milliseconds: null | number) =>
  milliseconds === null ? '-' : (milliseconds / 1000).toFixed(1);

/** The text of the power with two decimals. */
export const powerText = (power: null | number) => (power ?? 0).toFixed(2);

/** The text of the tick counter. */
const tickText = (tick: null | number) => String(tick);

/** The characters a digit span shows: constant strings, so writing one builds no string (T-331, `docs/research/allocation-gate-rule-v3.md` section 3). */
export const DIGIT_TEXT = [
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '-',
  ''
] as const;

/** The code of an empty span in {@link DIGIT_TEXT}, and of a dash. */
const EMPTY = 11;
const DASH = 10;

/** How many digit spans the tick counter has (a 32-bit tick is ten digits). */
export const TICK_DIGITS = 10;

/**
 * Writes a non-negative integer into digit spans, right-aligned, with no leading zeros (`textContent` of the parent reads
 * the same as `String(value)`); a negative value shows a dash. A span is written only when its character changes. `shown`
 * holds the code each span shows (initially any value that is not a digit, such as 255, to force the first write).
 */
export const writeDigits = (
  spans: readonly (HTMLElement | null)[],
  shown: Uint8Array,
  value: number
) => {
  const last = spans.length - 1;
  let rest = value < 0 ? 0 : Math.floor(value);

  for (let at = last; at >= 0; at -= 1) {
    let code = EMPTY;

    if (value < 0) {
      code = at === last ? DASH : EMPTY;
    } else if (at === last || rest > 0) {
      code = rest % 10;
      rest = Math.floor(rest / 10);
    }

    if (shown[at] !== code) {
      shown[at] = code;

      const span = spans[at];

      if (span !== null && span !== undefined) {
        span.textContent = DIGIT_TEXT[code] ?? '';
      }
    }
  }
};

/** One cached text: the number it was made from, and the text. */
type Cached = { number: null | number; text: string };

/** Reads the cached text, making a new string only when the number changed. */
const cached = (
  entry: Cached,
  number: null | number,
  make: (value: null | number) => string
) => {
  if (entry.number !== number) {
    entry.number = number;
    entry.text = make(number);
  }

  return entry.text;
};

/** Builds the live text of one bus; the three values are read from `bus.live`, `-` outside a match. */
export const createLiveText = (bus: GameBus): LiveText => {
  const clock: Cached = { number: Number.NaN, text: '-' };
  const power: Cached = { number: Number.NaN, text: '' };
  const tick: Cached = { number: Number.NaN, text: '' };
  const { live } = bus;

  return {
    /** Reads one value. */
    read: (key) => {
      if (!live.inMatch) {
        return '-';
      }

      switch (key) {
        case 'clock':
          return live.clockRunning
            ? cached(clock, live.clockMs, clockText)
            : '-';
        case 'power':
          return cached(power, live.power, powerText);
        case 'tick':
          return cached(tick, live.tick, tickText);
      }
    },
    /** Subscribes to the live values. */
    subscribe: bus.subscribeLive,
    /** The tick counter, `-1` outside a match. */
    tick: () => (live.inMatch ? live.tick : -1)
  };
};
