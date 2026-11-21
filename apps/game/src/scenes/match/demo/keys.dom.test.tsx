import { describe, expect, mock, test } from 'bun:test';

import {
  loadCustomHotkeys,
  shortcutStore
} from '../../../shell/shortcuts/bindings.ts';
import { attachDemoKeys, createDemoSpeed } from './keys.ts';

/** Sends a native-shaped keyboard edge and reports whether its default was consumed. */
const key = (
  value: string,
  code: string,
  type: 'keydown' | 'keyup',
  options: KeyboardEventInit = {}
) =>
  !document.body.dispatchEvent(
    new KeyboardEvent(type, {
      bubbles: true,
      cancelable: true,
      code,
      key: value,
      location: code.startsWith('Numpad') ? 3 : 0,
      ...options
    })
  );

/** Sends a complete press of a physical key with its corresponding layout value. */
const tap = (value: string, code: string) => {
  key(value, code, 'keydown');
  key(value, code, 'keyup');
};

// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
describe('demo bindings', () => {
  test('F3 and F4 fire once on keydown and are removed on detach', () => {
    const start = mock(() => undefined);
    const stop = mock(() => undefined);
    const detach = attachDemoKeys(window, { record: { start, stop } });

    try {
      expect(key('F3', 'F3', 'keydown')).toBe(true);
      expect(start).toHaveBeenCalledTimes(1);
      key('F3', 'F3', 'keydown', { repeat: true });
      key('F3', 'F3', 'keyup');
      expect(key('F4', 'F4', 'keydown', { altKey: true })).toBe(false);
      key('F4', 'F4', 'keyup', { altKey: true });
      expect(key('F4', 'F4', 'keydown')).toBe(true);
      expect(stop).toHaveBeenCalledTimes(1);
      key('F4', 'F4', 'keyup');
      expect(key('Enter', 'NumpadEnter', 'keydown')).toBe(false);
      expect(key('Enter', 'NumpadEnter', 'keyup')).toBe(false);
      expect(key('Escape', 'Escape', 'keydown')).toBe(false);
      expect(key('Escape', 'Escape', 'keyup')).toBe(false);
      expect(start).toHaveBeenCalledTimes(1);
      expect(stop).toHaveBeenCalledTimes(1);
    } finally {
      detach();
    }
    expect(key('F3', 'F3', 'keydown')).toBe(false);
    key('F3', 'F3', 'keyup');
    expect(start).toHaveBeenCalledTimes(1);
  });

  test('playback controls fire on key release in demos only', () => {
    const speed = createDemoSpeed();
    const exit = mock(() => undefined);
    const detach = attachDemoKeys(window, { playback: { exit, speed } });

    try {
      for (const button of ['F3', 'F4', 'Enter']) {
        expect(key(button, button, 'keydown')).toBe(false);
        expect(key(button, button, 'keyup')).toBe(false);
      }
      expect(speed.speed()).toBe(1);
      expect(key('+', 'NumpadAdd', 'keydown')).toBe(true);
      key('+', 'NumpadAdd', 'keydown', { repeat: true });
      expect(speed.speed()).toBe(1);
      expect(key('+', 'NumpadAdd', 'keyup')).toBe(true);
      expect(speed.speed()).toBe(2);

      tap('Enter', 'NumpadEnter');
      expect(speed.speed()).toBe(0);
      tap('Enter', 'NumpadEnter');
      expect(speed.speed()).toBe(2);
      tap('-', 'NumpadSubtract');
      expect(speed.speed()).toBe(1);
      tap('-', 'NumpadSubtract');
      expect(speed.speed()).toBe(0.5);
      tap('*', 'NumpadMultiply');
      expect(speed.speed()).toBe(1);

      key('Escape', 'Escape', 'keydown');
      expect(exit).toHaveBeenCalledTimes(0);
      key('Escape', 'Escape', 'keyup');
      expect(exit).toHaveBeenCalledTimes(1);
    } finally {
      detach();
    }
    expect(key('Escape', 'Escape', 'keydown')).toBe(false);
    expect(key('Escape', 'Escape', 'keyup')).toBe(false);
  });

  test('recording follows persisted profile changes while attached', () => {
    const start = mock(() => undefined);
    const detach = attachDemoKeys(window, {
      record: { start, stop: mock(() => undefined) }
    });
    try {
      expect(shortcutStore.setCustomHotkey('demoStart', 'B')).toEqual([]);
      expect(loadCustomHotkeys().demoStart).toBe('B');
      tap('F3', 'F3');
      expect(start).toHaveBeenCalledTimes(0);
      tap('b', 'KeyB');
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      detach();
      shortcutStore.resetCustomHotkey('demoStart');
    }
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
