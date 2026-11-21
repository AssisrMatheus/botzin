import { describe, expect, mock, test } from 'bun:test';

import { attachDemoKeys, createDemoSpeed } from './keys.ts';

/** Sends a key without depending on a browser, returning whether its default was consumed. */
const key = (
  target: EventTarget,
  code: string,
  type: 'keydown' | 'keyup',
  options: KeyboardEventInit = {}
) =>
  !target.dispatchEvent(
    Object.assign(new Event(type, { cancelable: true }), { code, ...options })
  );

// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
describe('demo bindings', () => {
  test('F3 and F4 fire once on keydown and are removed on detach', () => {
    const target = new EventTarget();
    const start = mock(() => undefined);
    const stop = mock(() => undefined);
    const detach = attachDemoKeys(target, { record: { start, stop } });

    expect(key(target, 'F3', 'keydown')).toBe(true);
    expect(key(target, 'F3', 'keydown', { repeat: true })).toBe(true);
    expect(key(target, 'F3', 'keyup')).toBe(true);
    expect(key(target, 'F4', 'keydown', { altKey: true })).toBe(false);
    expect(key(target, 'F4', 'keydown')).toBe(true);
    expect(key(target, 'NumpadEnter', 'keyup')).toBe(false);
    expect(key(target, 'Escape', 'keyup')).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);

    detach();
    expect(key(target, 'F3', 'keydown')).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
  });

  test('playback controls fire on key release in demos only', () => {
    const target = new EventTarget();
    const speed = createDemoSpeed();
    const exit = mock(() => undefined);
    const detach = attachDemoKeys(target, { playback: { exit, speed } });

    expect(key(target, 'F3', 'keydown')).toBe(false);
    expect(key(target, 'F4', 'keydown')).toBe(false);
    expect(key(target, 'Enter', 'keyup')).toBe(false);
    expect(key(target, 'NumpadAdd', 'keydown')).toBe(true);
    expect(speed.speed()).toBe(1);
    expect(key(target, 'NumpadAdd', 'keyup')).toBe(true);
    expect(speed.speed()).toBe(2);

    key(target, 'NumpadEnter', 'keyup');
    expect(speed.speed()).toBe(0);
    key(target, 'NumpadEnter', 'keyup');
    expect(speed.speed()).toBe(2);
    key(target, 'NumpadMultiply', 'keyup');
    expect(speed.speed()).toBe(1);

    key(target, 'Escape', 'keydown');
    expect(exit).toHaveBeenCalledTimes(0);
    key(target, 'Escape', 'keyup');
    expect(exit).toHaveBeenCalledTimes(1);
    detach();
    expect(key(target, 'Escape', 'keyup')).toBe(false);
  });

  test('the speed ladder follows the original bounds and pause row', () => {
    const speed = createDemoSpeed();

    for (const rate of [0.5, 0.25, 0.125, 0.0625, 0, 0]) {
      speed.step(-1);
      expect(speed.speed()).toBe(rate);
    }

    for (const rate of [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 16]) {
      speed.step(1);
      expect(speed.speed()).toBe(rate);
    }
  });
});
