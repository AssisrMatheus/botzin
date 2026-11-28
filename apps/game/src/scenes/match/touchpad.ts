// Laptop touchpads in a match: a two-finger swipe turns the camera by its raw pixel deltas, a pinch walks the zoom
// ladder, and a mouse wheel's notch still cycles the tray. The browser reports all three as `wheel` events; this module
// tells them apart without allocating.
// spec: docs/specs/ui/touch.md#laptop-touchpads

/** The legacy `wheelDelta` of one wheel notch (Win32 `WHEEL_DELTA`); a touchpad's fractional ticks are not multiples of it. */
const NOTCH = 120;

/** A gap longer than this, in ms, ends a touchpad stream; inside a stream every event stays a touchpad event. */
export const TOUCHPAD_STREAM_MS = 150;

/**
 * Pinch travel per zoom rung. Chromium's pinch `wheel` carries `deltaY = -100 ln(scale)`, so the touch pinch's step,
 * a distance ratio of 1.3 (`shell/touch/pointers.ts`), is `100 ln 1.3`, about 26.
 */
export const TOUCHPAD_PINCH_STEP = 100 * Math.log(1.3);

/** What one `wheel` event is: a mouse wheel's notch, a touchpad's two-finger swipe, or its pinch. */
export type WheelKind = 'notch' | 'pan' | 'pinch';

/** The fields of a `WheelEvent` the classifier reads; `wheelDeltaX` and `wheelDeltaY` are the legacy, untyped pair. */
export type WheelSample = {
  readonly ctrlKey: boolean;
  readonly deltaMode: number;
  readonly timeStamp: number;
  readonly wheelDeltaX?: unknown;
  readonly wheelDeltaY?: unknown;
};

/**
 * Whether an event's legacy ticks are whole notches. A browser without the legacy pair (a test DOM) counts as a mouse,
 * so its wheel keeps the notch path.
 * @param event the wheel event
 * @returns true for a mouse wheel's notch
 */
const wholeNotches = (event: WheelSample) => {
  const x = event.wheelDeltaX;
  const y = event.wheelDeltaY;
  if (typeof x !== 'number' || typeof y !== 'number') return true;
  return (x !== 0 || y !== 0) && x % NOTCH === 0 && y % NOTCH === 0;
};

/**
 * Creates the classifier of one attached control set. Its state is two doubles in a typed array: the time of the last
 * touchpad event and the pinch travel not yet spent on a rung.
 * @returns `classify` and `pinch`
 */
export const createTouchpadWheel = () => {
  // Slot 0: the last touchpad event's time stamp; slot 1: the pinch travel left over.
  const state = new Float64Array([Number.NEGATIVE_INFINITY, 0]);

  return {
    /**
     * Classifies a `wheel` event. `deltaMode` is read first: Firefox keeps a mouse wheel in line mode only when a
     * listener reads the mode before the deltas, and line or page mode is always a mouse wheel. A pixel-mode event
     * whose legacy ticks are not whole notches starts a touchpad stream, and the stream keeps every event until a
     * gap of `TOUCHPAD_STREAM_MS`, so a swipe step that happens to land on a whole notch never cycles the tray.
     * @param event the wheel event
     * @returns the event's kind
     */
    classify: (event: WheelSample): WheelKind => {
      if (event.deltaMode !== 0) return 'notch';
      const latched = event.timeStamp - (state[0] ?? 0) <= TOUCHPAD_STREAM_MS;
      if (!latched && wholeNotches(event)) return 'notch';
      if (!latched) state[1] = 0;
      state[0] = event.timeStamp;
      // A touchpad pinch arrives as a `wheel` with `ctrlKey` set (Chromium, Firefox, Safari).
      return event.ctrlKey ? 'pinch' : 'pan';
    },
    /**
     * Adds one pinch event's travel; returns the rung to step, at most one per event.
     * @param deltaY the pinch event's `deltaY` (negative while the fingers spread)
     * @returns toward the scope (1), toward the map (-1) or no step (0)
     */
    pinch: (deltaY: number): -1 | 0 | 1 => {
      const travel = (state[1] ?? 0) + deltaY;
      if (travel <= -TOUCHPAD_PINCH_STEP) {
        state[1] = travel + TOUCHPAD_PINCH_STEP;
        return 1;
      }
      if (travel >= TOUCHPAD_PINCH_STEP) {
        state[1] = travel - TOUCHPAD_PINCH_STEP;
        return -1;
      }
      state[1] = travel;
      return 0;
    }
  };
};
