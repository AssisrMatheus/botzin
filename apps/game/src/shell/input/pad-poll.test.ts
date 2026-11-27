// spec: docs/specs/ui/gamepad.md#the-pad-reader
import { describe, expect, test } from 'bun:test';

import { createPadPoller, type PadSink } from './pad-poll.ts';
import { createRepeat, REPEAT } from './pad-repeat.ts';
import { createPadState, createPadTuning, PAD } from './pad-state.ts';

/** A fake standard pad and a poller over it, with every edge and use recorded. */
const setup = () => {
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    touched: false,
    value: 0
  }));
  const pad = {
    axes: [0, 0, 0, 0],
    buttons,
    connected: true,
    timestamp: 1
  };
  let pads: (null | typeof pad)[] = [pad];
  const edges: string[] = [];
  let uses = 0;
  let mode = 'pointer';
  const state = createPadState();
  const sink: PadSink = {
    /** `connection`. */
    connection: () => undefined,
    /** `edge`. */
    edge: (control, edge) => edges.push(`${String(control)}:${edge}`),
    /** `frame`. */
    frame: () => undefined,
    state,
    tuning: createPadTuning(),
    /** `used`. */
    used: () => {
      uses += 1;
      if (mode === 'gamepad') return false;
      mode = 'gamepad';
      return true;
    }
  };
  const poller = createPadPoller(sink, {
    /** Cancels a frame. */
    cancelFrame: () => undefined,
    /** Reads the pads. */
    getGamepads: () => pads as unknown as Gamepad[],
    /** Whether the page is hidden. */
    hidden: () => false,
    /** Asks for a frame. */
    requestFrame: () => 1
  });
  let time = 0;
  return {
    /** Sets an axis and stamps the pad. */
    axis: (index: number, value: number) => {
      pad.axes[index] = value;
      pad.timestamp += 1;
    },
    /** Sets a button's value (pressed at 0.5) and stamps the pad. */
    button: (index: number, value: number, pressed = value >= 0.5) => {
      const button = buttons[index];
      if (button !== undefined) {
        button.value = value;
        button.pressed = pressed;
      }
      pad.timestamp += 1;
    },
    edges,
    pad,
    /** Polls once, 16 ms after the last. */
    poll: () => {
      poller.poll((time += 16));
    },
    /** Polls at an absolute time. */
    pollAt: (now: number) => {
      time = now;
      poller.poll(now);
    },
    /** `setMode`. */
    setMode: (next: string) => {
      mode = next;
    },
    /** `setPads`. */
    setPads: (next: (null | typeof pad)[]) => {
      pads = next;
    },
    state,
    /** `uses`. */
    uses: () => uses
  };
};

describe('pad poller', () => {
  test('a stick at 0.49 does not count as use; 0.5 does, once', () => {
    const pad = setup();
    pad.axis(0, 0.49);
    pad.poll();
    expect(pad.uses()).toBe(0);
    pad.axis(0, 0.5);
    pad.poll();
    expect(pad.uses()).toBe(1);
    expect(pad.state.modeChanged).toBe(true);
    pad.poll();
    expect(pad.uses()).toBe(1);
    expect(pad.state.modeChanged).toBe(false);
  });

  test('a right stick crossing half deflection counts too; drift under it never', () => {
    const pad = setup();
    pad.axis(3, 0.3);
    pad.axis(2, 0.3);
    pad.poll();
    expect(pad.uses()).toBe(0);
    pad.axis(2, 0.45);
    pad.poll();
    expect(pad.uses()).toBe(1);
  });

  test('a button edge counts as use; a pad held from the first poll counts as one edge', () => {
    const pad = setup();
    pad.button(PAD.a, 1);
    pad.poll();
    pad.poll();
    pad.poll();
    expect(pad.uses()).toBe(1);
    expect(pad.edges).toEqual(['0:press']);
    pad.button(PAD.a, 0);
    pad.poll();
    expect(pad.edges).toEqual(['0:press', '0:release']);
  });

  test('an equal timestamp skips the copy', () => {
    const pad = setup();
    pad.poll();
    const button = pad.pad.buttons[PAD.b];
    if (button !== undefined) {
      button.value = 1;
      button.pressed = true;
    }
    pad.poll();
    expect(pad.state.values[PAD.b]).toBe(0);
    pad.pad.timestamp += 1;
    pad.poll();
    expect(pad.state.values[PAD.b]).toBe(1);
  });

  test('the triggers press at 0.5 and release at 0.3', () => {
    const pad = setup();
    pad.button(PAD.rt, 0.49, true);
    pad.poll();
    expect(pad.edges).toEqual([]);
    pad.button(PAD.rt, 0.5);
    pad.poll();
    expect(pad.edges).toEqual(['7:press']);
    pad.button(PAD.rt, 0.31, false);
    pad.poll();
    expect(pad.edges).toEqual(['7:press']);
    pad.button(PAD.rt, 0.3, false);
    pad.poll();
    expect(pad.edges).toEqual(['7:press', '7:release']);
  });

  test('a stick direction starts at 0.6, holds down to 0.4, and starts again after 0.39', () => {
    const pad = setup();
    pad.axis(0, 0.59);
    pad.poll();
    expect(pad.state.held[PAD.leftStickRight]).toBe(0);
    pad.axis(0, 0.6);
    pad.poll();
    expect(pad.state.held[PAD.leftStickRight]).toBe(1);
    pad.axis(0, 0.41);
    pad.poll();
    expect(pad.state.held[PAD.leftStickRight]).toBe(1);
    pad.axis(0, 0.39);
    pad.poll();
    expect(pad.state.held[PAD.leftStickRight]).toBe(0);
    pad.axis(0, 0.6);
    pad.poll();
    expect(pad.edges.filter((edge) => edge === '20:press')).toHaveLength(2);
  });

  test('a stick direction follows the dominant axis (up is negative y)', () => {
    const pad = setup();
    pad.axis(2, -0.3);
    pad.axis(3, -0.7);
    pad.poll();
    expect(pad.state.held[PAD.rightStickUp]).toBe(1);
    expect(pad.state.held[PAD.rightStickLeft]).toBe(0);
  });

  test('a held D-pad repeats 400 ms after the press, then every 110 ms, on the polls at or after each due time', () => {
    const pad = setup();
    pad.button(PAD.right, 1);
    const times: number[] = [];
    for (let now = 100; now <= 720; now += 12) {
      const before = pad.edges.length;
      pad.pollAt(now);
      if (pad.edges.length > before) times.push(now);
    }
    expect(times).toEqual([100, 508, 616]);
    expect(pad.edges).toEqual(['15:press', '15:repeat', '15:repeat']);
  });

  test('the last pad leaving releases what it held and reports the pad gone', () => {
    const pad = setup();
    pad.button(PAD.lt, 1);
    pad.poll();
    pad.setPads([null]);
    pad.poll();
    expect(pad.edges).toEqual(['6:press', '6:release']);
    expect(pad.state.connected).toBe(false);
  });

  test('a press on a second pad makes it the active one', () => {
    const first = setup();
    const second = {
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, index) => ({
        pressed: index === PAD.b,
        touched: false,
        value: index === PAD.b ? 1 : 0
      })),
      connected: true,
      timestamp: 5
    };
    first.poll();
    first.setPads([first.pad, second]);
    first.poll();
    expect(first.state.values[PAD.b]).toBe(1);
    expect(first.edges).toEqual(['1:press']);
  });
});

describe('pad repeat', () => {
  test('a direction held from 0 fires at 0, 400, 510 and 620', () => {
    const repeat = createRepeat(1);
    const fired: number[] = [];
    for (let now = 0; now <= 650; now += 1)
      if (repeat.step(0, true, now, 400, 110) !== REPEAT.none) fired.push(now);
    expect(fired).toEqual([0, 400, 510, 620]);
  });

  test('exactly once by 399 ms; released at 450 and pressed at 460 fires at 460', () => {
    const repeat = createRepeat(1);
    let count = 0;
    for (let now = 0; now <= 399; now += 1)
      if (repeat.step(0, true, now, 400, 110) !== REPEAT.none) count += 1;
    expect(count).toBe(1);
    expect(repeat.step(0, true, 400, 400, 110)).toBe(REPEAT.repeat);
    expect(repeat.step(0, false, 450, 400, 110)).toBe(REPEAT.release);
    expect(repeat.step(0, true, 460, 400, 110)).toBe(REPEAT.press);
    expect(repeat.step(0, true, 470, 400, 110)).toBe(REPEAT.none);
  });
});
