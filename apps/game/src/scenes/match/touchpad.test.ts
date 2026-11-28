// spec: docs/specs/ui/touch.md#laptop-touchpads
import { expect, test } from 'bun:test';

import {
  createTouchpadWheel,
  TOUCHPAD_PINCH_STEP,
  TOUCHPAD_STREAM_MS,
  type WheelSample
} from './touchpad.ts';

/** A pixel-mode wheel event with legacy ticks. */
const event = (
  timeStamp: number,
  wheelDeltaY: unknown,
  wheelDeltaX: unknown = 0,
  ctrlKey = false,
  deltaMode = 0
): WheelSample => ({
  ctrlKey,
  deltaMode,
  timeStamp,
  wheelDeltaX,
  wheelDeltaY
});

test('whole notches, line mode and a browser without legacy ticks are a mouse wheel', () => {
  const touchpad = createTouchpadWheel();
  expect(touchpad.classify(event(0, -120))).toBe('notch');
  expect(touchpad.classify(event(10, 240))).toBe('notch');
  expect(touchpad.classify(event(20, 0, 120))).toBe('notch');
  expect(touchpad.classify(event(30, 7, 0, false, 1))).toBe('notch');
  expect(
    touchpad.classify({ ctrlKey: false, deltaMode: 0, timeStamp: 40 })
  ).toBe('notch');
  // A notch with Ctrl stays a notch: the tray cycles and the page zooms, as before.
  expect(touchpad.classify(event(50, -120, 0, true))).toBe('notch');
});

test('fractional ticks start a touchpad stream that keeps whole-notch steps until a gap', () => {
  const touchpad = createTouchpadWheel();
  expect(touchpad.classify(event(0, -37))).toBe('pan');
  expect(touchpad.classify(event(16, 0, 45))).toBe('pan');
  // A swipe step that lands on a whole notch inside the stream is still the swipe.
  expect(touchpad.classify(event(32, 120))).toBe('pan');
  expect(touchpad.classify(event(32 + TOUCHPAD_STREAM_MS, -120))).toBe('pan');
  // After the gap the same step is a notch again.
  expect(touchpad.classify(event(64 + 3 * TOUCHPAD_STREAM_MS, -120))).toBe(
    'notch'
  );
  // Line mode never joins a stream.
  expect(touchpad.classify(event(1000, -13))).toBe('pan');
  expect(touchpad.classify(event(1010, -3, 0, false, 1))).toBe('notch');
});

test('a pinch walks one rung per step of travel, carries the rest and resets with a new stream', () => {
  const touchpad = createTouchpadWheel();
  expect(touchpad.classify(event(0, 30, 0, true))).toBe('pinch');
  expect(touchpad.pinch(-10)).toBe(0);
  expect(touchpad.pinch(-(TOUCHPAD_PINCH_STEP - 10))).toBe(1);
  expect(touchpad.pinch(-TOUCHPAD_PINCH_STEP * 1.5)).toBe(1);
  // Half a step is carried: a quarter back is not a rung, the rest of the way out is.
  expect(touchpad.pinch(TOUCHPAD_PINCH_STEP / 4)).toBe(0);
  expect(touchpad.pinch(TOUCHPAD_PINCH_STEP * 1.25)).toBe(-1);
  expect(touchpad.pinch(TOUCHPAD_PINCH_STEP * 0.9)).toBe(0);
  // A new stream drops the travel left over.
  expect(touchpad.classify(event(1000, 30, 0, true))).toBe('pinch');
  expect(touchpad.pinch(TOUCHPAD_PINCH_STEP * 0.2)).toBe(0);
});
