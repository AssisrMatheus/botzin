// spec: docs/specs/ui/gamepad.md#input-mode
import { describe, expect, test } from 'bun:test';

import type { PadEnvironment } from './pad-poll.ts';

import {
  createInputMode,
  INPUT_MODE_ATTRIBUTE,
  type InputEnvironment
} from './input-mode.ts';
import { attachPadMatch } from './pad-match.ts';
import { createPadPoller } from './pad-poll.ts';
import { createPadPort, type PadControls } from './pad-port.ts';
import { createPadTuning, PAD } from './pad-state.ts';

/** An event target whose listeners a test calls with plain objects (a real `Event` can never be trusted). */
const createFakeTarget = () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    /** `addEventListener`. */
    addEventListener: (type: string, listener: unknown) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener as (event: unknown) => void);
      listeners.set(type, set);
    },
    /** How many listeners a type has. */
    count: (type: string) => listeners.get(type)?.size ?? 0,
    /** `dispatchEvent`. */
    dispatchEvent: () => true,
    /** Calls every listener of `type` with `event`. */
    fire: (type: string, event: Record<string, unknown> = {}) => {
      for (const listener of listeners.get(type) ?? [])
        listener({ isTrusted: true, type, ...event });
    },
    /** `removeEventListener`. */
    removeEventListener: (type: string, listener: unknown) => {
      listeners.get(type)?.delete(listener as (event: unknown) => void);
    }
  };
};

/** One fake standard pad, mutated by the test. */
const createFakePad = () => {
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    touched: false,
    value: 0
  }));
  const pad = {
    axes: [0, 0, 0, 0],
    buttons,
    connected: true,
    id: 'Fake (STANDARD GAMEPAD)',
    index: 0,
    mapping: 'standard',
    timestamp: 1
  };
  return {
    /** Sets an axis. */
    axis: (index: number, value: number) => {
      pad.axes[index] = value;
      pad.timestamp += 1;
    },
    /** Sets a button. */
    button: (index: number, value: number) => {
      const button = buttons[index];
      if (button !== undefined) {
        button.value = value;
        button.pressed = value >= 0.5;
      }
      pad.timestamp += 1;
    },
    pad: pad as unknown as Gamepad
  };
};

/** A full fake environment: the root's attribute writes are counted. */
const setup = (touchOnly = false) => {
  const target = createFakeTarget();
  const document = createFakeTarget();
  const attributes = new Map<string, string>();
  let writes = 0;
  let pads: (Gamepad | null)[] = [null, null, null, null];
  const frames: ((time: number) => void)[] = [];
  const environment: InputEnvironment & PadEnvironment = {
    /** Cancels a frame. */
    cancelFrame: () => undefined,
    document,
    /** Reads the pads. */
    getGamepads: () => pads,
    /** Whether the page is hidden. */
    hidden: () => false,
    /** Asks for a frame. */
    requestFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    root: {
      /** `removeAttribute`. */
      removeAttribute: (name: string) => {
        attributes.delete(name);
      },
      /** `setAttribute`. */
      setAttribute: (name: string, value: string) => {
        writes += 1;
        attributes.set(name, value);
      }
    },
    target
  };
  const state = createInputMode(() => touchOnly, {
    /** `environment`. */
    environment: () => environment,
    /** `loadPoller`. */
    loadPoller: () => Promise.resolve({ createPadPoller })
  });
  return {
    /** `attribute`. */
    attribute: () => attributes.get(INPUT_MODE_ATTRIBUTE),
    document,
    environment,
    /** Runs the queued animation frames once at `time`. */
    frame: (time: number) => {
      const queued = frames.splice(0);
      for (const callback of queued) callback(time);
    },
    /** `setPads`. */
    setPads: (next: (Gamepad | null)[]) => {
      pads = next;
    },
    state,
    target,
    /** `writes`. */
    writes: () => writes
  };
};

/** Waits for the lazy poller to load. */
const loaded = () => Promise.resolve().then(() => undefined);

describe('input mode', () => {
  test('starts pointer, or touch on a touch-only device, and writes the root attribute', () => {
    const desktop = setup();
    expect(desktop.state.current()).toBe('pointer');
    expect(desktop.attribute()).toBe('pointer');
    const phone = setup(true);
    expect(phone.state.current()).toBe('touch');
    expect(phone.attribute()).toBe('touch');
  });

  test('in pointer mode only pointerdown and gamepadconnected listen', () => {
    const { target } = setup();
    expect(target.count('pointerdown')).toBe(1);
    expect(target.count('gamepadconnected')).toBe(1);
    expect(target.count('mousemove')).toBe(0);
    expect(target.count('keydown')).toBe(0);
    expect(target.count('wheel')).toBe(0);
  });

  test('a trusted key gives pointer; an untrusted one changes nothing', () => {
    const { state, target } = setup();
    state.set('gamepad');
    expect(target.count('keydown')).toBe(1);
    target.fire('keydown', { isTrusted: false, key: 'Escape' });
    expect(state.current()).toBe('gamepad');
    target.fire('keydown', { key: 'a' });
    expect(state.current()).toBe('pointer');
    expect(target.count('keydown')).toBe(0);
    expect(target.count('mousemove')).toBe(0);
  });

  test('mouse moves of 3 px then 0 px change nothing; 4 px gives pointer', () => {
    const { state, target } = setup();
    state.set('gamepad');
    target.fire('mousemove', { movementX: 2, movementY: 1 });
    target.fire('mousemove', { movementX: 0, movementY: 0 });
    expect(state.current()).toBe('gamepad');
    target.fire('mousemove', { movementX: -1, movementY: 0 });
    expect(state.current()).toBe('pointer');
  });

  test('a wheel turn gives pointer', () => {
    const { state, target } = setup();
    state.set('gamepad');
    target.fire('wheel', { deltaY: 10 });
    expect(state.current()).toBe('pointer');
  });

  test('a touch pointerdown gives touch; a mouse one gives pointer', () => {
    const { state, target } = setup();
    state.set('gamepad');
    target.fire('pointerdown', { pointerType: 'touch' });
    expect(state.current()).toBe('touch');
    target.fire('pointerdown', { pointerType: 'mouse' });
    expect(state.current()).toBe('pointer');
  });

  test("in touch mode the phone's own keyboard typing into a field keeps touch", () => {
    const { state, target } = setup(true);
    target.fire('keydown', {
      isComposing: false,
      key: 'Unidentified',
      target: null
    });
    expect(state.current()).toBe('touch');
    target.fire('keydown', {
      key: 'a',
      target: { isContentEditable: false, tagName: 'INPUT' }
    });
    expect(state.current()).toBe('touch');
    target.fire('keydown', { key: 'a', target: null });
    expect(state.current()).toBe('pointer');
  });

  test('onChange runs before set returns, with the previous mode', () => {
    const { state } = setup();
    const seen: string[] = [];
    state.onChange((next, previous) => seen.push(`${previous}>${next}`));
    state.set('gamepad');
    expect(seen).toEqual(['pointer>gamepad']);
    state.set('gamepad');
    expect(seen).toHaveLength(1);
  });

  test('gamepadconnected alone changes nothing; a press gives gamepad; a still pad writes nothing', async () => {
    const test = setup();
    const fake = createFakePad();
    test.setPads([fake.pad, null, null, null]);
    const connections: boolean[] = [];
    test.state.pad.onConnection((connected) => connections.push(connected));
    test.target.fire('gamepadconnected', {});
    await loaded();
    let time = 0;
    for (let index = 0; index < 10; index += 1) test.frame((time += 16));
    expect(test.state.current()).toBe('pointer');
    expect(connections).toEqual([true]);
    fake.button(PAD.a, 1);
    test.frame((time += 16));
    expect(test.state.current()).toBe('gamepad');
    const writes = test.writes();
    let changes = 0;
    test.state.onChange(() => (changes += 1));
    for (let index = 0; index < 100; index += 1) test.frame((time += 16));
    expect(test.writes()).toBe(writes);
    expect(changes).toBe(0);
  });

  test('the last pad leaving in gamepad mode falls back to the device mode', async () => {
    const test = setup(true);
    const fake = createFakePad();
    test.setPads([fake.pad]);
    test.target.fire('gamepadconnected', {});
    await loaded();
    fake.button(PAD.rt, 1);
    test.frame(16);
    expect(test.state.current()).toBe('gamepad');
    const released: number[] = [];
    test.state.pad.onEdge((control, edge) => {
      if (edge === 'release') released.push(control);
    });
    test.setPads([null]);
    test.frame(40);
    expect(released).toEqual([PAD.rt]);
    expect(test.state.current()).toBe('touch');
    expect(test.state.pad.connected()).toBe(false);
  });

  // spec: docs/specs/ui/gamepad.md#in-match-mapping
  test('A on the Escape menu resumes without jumping, though the menu listened first and closed in the same poll', async () => {
    const test = setup();
    const fake = createFakePad();
    test.setPads([fake.pad]);
    test.target.fire('gamepadconnected', {});
    await loaded();
    let scope = false;
    // The menu's pad navigation, registered before the match (the pad was used in the menu first): A resumes.
    test.state.pad.onEdge((control, edge) => {
      if (control === PAD.a && edge === 'press') scope = true;
    });
    const calls: string[] = [];
    const port = createPadPort();
    port.set(
      new Proxy({} as PadControls, {
        /** Every entry records its name. */
        get:
          (_target, name) =>
          (...values: unknown[]) => {
            calls.push(String(name) + '(' + values.map(String).join(',') + ')');
          }
      })
    );
    const detach = attachPadMatch(test.state.pad, {
      /** Toggles the menu. */
      escape: () => undefined,
      /** No chat in the test. */
      openChat: () => undefined,
      /** Not this client's turn. */
      ownTurn: () => false,
      port,
      /** No rumble in the test. */
      rumble: () => undefined,
      /** Whether the match owns the input. */
      scopeActive: () => scope,
      tuning: createPadTuning()
    });
    fake.button(PAD.a, 1);
    test.frame(16);
    expect(scope).toBe(true);
    expect(calls.filter((call) => call.startsWith('jump'))).toEqual([]);
    fake.button(PAD.a, 0);
    test.frame(32);
    fake.button(PAD.a, 1);
    test.frame(48);
    expect(calls.filter((call) => call.startsWith('jump'))).toEqual(['jump()']);
    detach();
  });

  test('dispose removes every listener and the attribute', () => {
    const { attribute, document, state, target } = setup();
    state.set('touch');
    state.dispose();
    expect(target.count('pointerdown')).toBe(0);
    expect(target.count('keydown')).toBe(0);
    expect(target.count('gamepadconnected')).toBe(0);
    expect(document.count('visibilitychange')).toBe(0);
    expect(attribute()).toBeUndefined();
  });
});
