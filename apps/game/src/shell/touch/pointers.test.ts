// spec: docs/specs/ui/touch.md#gestures
// Design section 9, check 2, and the mutations it must catch (1, 2, 7, 10).
import { describe, expect, test } from 'bun:test';

import { createRecognizer, round16, type TouchSink } from './pointers.ts';
import { LAYOUT_FLOATS, touchLayout, ZONE } from './touch-layout.ts';

/** Every sink call, as text, in order. */
const recordingSink = () => {
  const calls: string[] = [];
  const axes: [number, number][] = [];
  const looks: [number, number][] = [];
  const sink: TouchSink = {
    /** Forwards the stick output. */
    axes: (x, y) => {
      axes.push([x, y]);
    },
    /** Drops the charge. */
    cancel: () => calls.push('cancel'),
    /** Forwards the trigger. */
    fire: (down) => calls.push(`fire ${String(down)}`),
    /** Marks FIRE pressed. */
    firePressed: (on) => calls.push(`pressed ${String(on)}`),
    /** Forwards free look. */
    freeLook: (on) => calls.push(`freeLook ${String(on)}`),
    /** Forwards a jump. */
    jump: () => calls.push('jump'),
    /** Handles a long press on a HUD box. */
    longPress: (zone) => calls.push(`long ${String(zone)}`),
    /** Forwards a look step. */
    look: (dx, dy) => {
      looks.push([dx, dy]);
    },
    /** Hides the stick. */
    stickHide: () => calls.push('stick hide'),
    /** Moves the knob. */
    stickKnob: () => undefined,
    /** Shows the stick. */
    stickShow: (x, y) => calls.push(`stick show ${String(x)} ${String(y)}`),
    /** Handles a swipe on a HUD box. */
    swipe: (zone, direction) =>
      calls.push(`swipe ${String(zone)} ${String(direction)}`),
    /** Handles a tap on a HUD box. */
    tap: (zone) => calls.push(`tap ${String(zone)}`),
    /** Forwards a zoom rung. */
    zoom: (direction) => calls.push(`zoom ${String(direction)}`)
  };
  return { axes, calls, looks, sink };
};

/**
 * A recogniser on the 844x390 layout, list closed, on this client's active turn with FIRE shown.
 * @returns the recogniser and its recording
 */
const setup = () => {
  const layout = touchLayout(844, 390, false, new Float32Array(LAYOUT_FLOATS));
  const record = recordingSink();
  const recognizer = createRecognizer(record.sink, layout);
  recognizer.setFlags(true, true);
  return { ...record, layout, recognizer };
};

/** A point in Z-MOVE (0..338 x 52..281), far enough from its edges for the base to sit under the thumb. */
const STICK = { x: 150, y: 160 } as const;
/** A point on the free canvas right of Z-MOVE (Z-LOOK). */
const LOOK = { x: 500, y: 160 } as const;

describe('the stick (dead zone, lattice, clamp)', () => {
  test('8 px of 56 is inside the dead zone; 32 px gives 0.5; 80 px clamps to 1 (mutations 1, 2)', () => {
    const { axes, recognizer } = setup();
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 8, STICK.y);
    expect(axes.at(-1)).toEqual([0, 0]);
    recognizer.move(1, STICK.x + 32, STICK.y);
    // round16((0.571 - 0.15) / 0.85) = round16(0.496) = 0.5
    expect(axes.at(-1)).toEqual([0.5, 0]);
    recognizer.move(1, STICK.x + 80, STICK.y);
    expect(axes.at(-1)).toEqual([1, 0]);
    // Up the screen is forward.
    recognizer.move(1, STICK.x, STICK.y - 80);
    expect(axes.at(-1)).toEqual([0, 1]);
    // Every output is on the 1/16 lattice.
    recognizer.move(1, STICK.x - 20, STICK.y + 25);
    const [x, y] = axes.at(-1) ?? [Number.NaN, Number.NaN];
    expect(round16(x)).toBe(x);
    expect(round16(y)).toBe(y);
    recognizer.up(1, STICK.x, STICK.y, 100);
    expect(axes.at(-1)).toEqual([0, 0]);
  });

  test('the base appears under the thumb, kept a radius inside Z-MOVE; it shows only on an enabled turn (mutation 7)', () => {
    const { calls, recognizer } = setup();
    recognizer.down(1, 10, 60, 0);
    expect(calls).toEqual(['stick show 56 108']);
    recognizer.up(1, 10, 60, 50);
    calls.length = 0;
    recognizer.setFlags(false, false);
    recognizer.down(2, STICK.x, STICK.y, 100);
    expect(calls).toEqual([]);
  });

  test('pointercancel frees its slot and zeroes the axes (mutation 10)', () => {
    const { axes, calls, recognizer } = setup();
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 80, STICK.y);
    recognizer.up(1, STICK.x + 80, STICK.y, 100, true);
    expect(axes.at(-1)).toEqual([0, 0]);
    expect(calls.at(-1)).toBe('stick hide');
    // The slot is free: four new fingers fit, a fifth does not.
    for (let id = 10; id < 14; id += 1)
      expect(recognizer.down(id, LOOK.x, LOOK.y + id, 200)).not.toBe(-1);
    expect(recognizer.down(14, LOOK.x, LOOK.y, 200)).toBe(-1);
  });

  test('the turn ending under a held stick releases it', () => {
    const { axes, calls, recognizer } = setup();
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 80, STICK.y);
    recognizer.setFlags(false, false);
    expect(axes.at(-1)).toEqual([0, 0]);
    expect(calls.at(-1)).toBe('stick hide');
    recognizer.move(1, STICK.x + 10, STICK.y);
    expect(axes.at(-1)).toEqual([0, 0]);
  });
});

describe('look, jump, pinch', () => {
  test('a 7 px drag sends no look delta, a 9 px drag does, at the gain', () => {
    const { looks, recognizer } = setup();
    recognizer.down(1, LOOK.x, LOOK.y, 0);
    recognizer.move(1, LOOK.x + 7, LOOK.y);
    expect(looks).toEqual([]);
    recognizer.up(1, LOOK.x + 7, LOOK.y, 100);
    recognizer.down(2, LOOK.x, LOOK.y, 1000);
    recognizer.move(2, LOOK.x + 9, LOOK.y);
    expect(looks).toEqual([[4.5, 0]]);
    recognizer.move(2, LOOK.x + 19, LOOK.y - 4);
    expect(looks.at(-1)).toEqual([5, -2]);
  });

  test('with the stick off (the default layer), the own turn looks in Z-MOVE and still jumps on a double tap', () => {
    const { calls, looks, recognizer } = setup();
    recognizer.setFlags(true, true, false);
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 20, STICK.y);
    recognizer.up(1, STICK.x + 20, STICK.y, 100);
    expect(looks).toEqual([[10, 0]]);
    expect(calls.some((call) => call.startsWith('stick show'))).toBe(false);
    recognizer.down(2, STICK.x, STICK.y, 1000);
    recognizer.up(2, STICK.x, STICK.y, 1050);
    recognizer.down(3, STICK.x, STICK.y, 1200);
    expect(calls).toContain('jump');
  });

  test('pressing FIRE lets a walking thumb go; while FIRE is held Z-MOVE looks', () => {
    const { axes, calls, looks, recognizer } = setup();
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 80, STICK.y);
    expect(axes.at(-1)).toEqual([1, 0]);
    recognizer.down(2, 792, 184, 100);
    expect(axes.at(-1)).toEqual([0, 0]);
    expect(calls).toEqual([
      `stick show ${String(STICK.x)} ${String(STICK.y)}`,
      'stick hide',
      'pressed true',
      'fire true'
    ]);
    // The old thumb no longer walks; a new one on the left looks.
    recognizer.move(1, STICK.x + 40, STICK.y);
    expect(axes.at(-1)).toEqual([0, 0]);
    recognizer.down(3, STICK.x, STICK.y, 200);
    recognizer.move(3, STICK.x + 20, STICK.y);
    expect(looks).toEqual([[10, 0]]);
  });

  test('out of turn the stick zone looks too (orbit camera)', () => {
    const { looks, recognizer } = setup();
    recognizer.setFlags(false, false);
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 20, STICK.y);
    expect(looks).toEqual([[10, 0]]);
  });

  test('two taps 250 ms apart jump once; 350 ms apart never', () => {
    const near = setup();
    near.recognizer.down(1, LOOK.x, LOOK.y, 0);
    near.recognizer.up(1, LOOK.x, LOOK.y, 50);
    near.recognizer.down(2, LOOK.x + 5, LOOK.y, 300);
    near.recognizer.up(2, LOOK.x + 5, LOOK.y, 350);
    // A third tap right after is not a second jump.
    near.recognizer.down(3, LOOK.x, LOOK.y, 450);
    near.recognizer.up(3, LOOK.x, LOOK.y, 500);
    expect(near.calls.filter((call) => call === 'jump')).toEqual(['jump']);
    const far = setup();
    far.recognizer.down(1, LOOK.x, LOOK.y, 0);
    far.recognizer.up(1, LOOK.x, LOOK.y, 50);
    far.recognizer.down(2, LOOK.x, LOOK.y, 400);
    far.recognizer.up(2, LOOK.x, LOOK.y, 450);
    expect(far.calls).toEqual([]);
  });

  test('a pinch from 100 to 131 px steps once toward the scope; to 125 px not at all; in again steps back', () => {
    const once = setup();
    once.recognizer.down(1, 450, 160, 0);
    once.recognizer.down(2, 550, 160, 0);
    once.recognizer.move(2, 581, 160);
    expect(once.calls).toEqual(['zoom 1']);
    once.recognizer.move(2, 520, 160);
    expect(once.calls).toEqual(['zoom 1', 'zoom -1']);
    const none = setup();
    none.recognizer.down(1, 450, 160, 0);
    none.recognizer.down(2, 550, 160, 0);
    none.recognizer.move(2, 575, 160);
    expect(none.calls).toEqual([]);
    expect(none.looks).toEqual([]);
  });

  test('two fingers moving together are a free-look pan, released on lift', () => {
    const { calls, looks, recognizer } = setup();
    recognizer.down(1, 450, 160, 0);
    recognizer.down(2, 550, 160, 0);
    recognizer.move(1, 450, 180);
    recognizer.move(2, 550, 180);
    expect(calls).toEqual(['freeLook true']);
    expect(looks.length).toBeGreaterThan(0);
    recognizer.up(1, 450, 180, 100);
    expect(calls).toEqual(['freeLook true', 'freeLook false']);
    // The finger still down does nothing more.
    const before = looks.length;
    recognizer.move(2, 600, 180);
    expect(looks.length).toBe(before);
  });
});

describe('FIRE and the HUD boxes', () => {
  test('CANCEL while FIRE is held lets FIRE go without a release; without FIRE held the spot is canvas', () => {
    const { calls, layout, looks, recognizer } = setup();
    const at = ZONE.cancel * 4;
    const x = ((layout[at] ?? 0) + (layout[at + 1] ?? 0)) / 2;
    const y = ((layout[at + 2] ?? 0) + (layout[at + 3] ?? 0)) / 2;
    recognizer.setFlags(true, true, false);
    recognizer.down(1, 792, 184, 0);
    recognizer.down(2, x, y, 500);
    expect(calls).toEqual([
      'pressed true',
      'fire true',
      'pressed false',
      'cancel'
    ]);
    recognizer.up(2, x, y, 600);
    recognizer.up(1, 792, 184, 700);
    // No `fire false`: lifting FIRE's finger after a cancel does not shoot.
    expect(calls).toEqual([
      'pressed true',
      'fire true',
      'pressed false',
      'cancel'
    ]);
    calls.length = 0;
    recognizer.down(3, x, y, 1000);
    recognizer.move(3, x + 20, y);
    recognizer.up(3, x + 20, y, 1100);
    expect(calls).toEqual([]);
    expect(looks).toEqual([[10, 0]]);
  });

  test('FIRE holds on press and releases on lift anywhere; hidden FIRE is canvas', () => {
    const { calls, recognizer } = setup();
    recognizer.down(1, 792, 184, 0);
    expect(calls).toEqual(['pressed true', 'fire true']);
    recognizer.move(1, 400, 300);
    recognizer.up(1, 400, 300, 1000);
    expect(calls).toEqual([
      'pressed true',
      'fire true',
      'pressed false',
      'fire false'
    ]);
    calls.length = 0;
    recognizer.setFlags(false, true);
    recognizer.down(2, 792, 184, 2000);
    recognizer.up(2, 792, 184, 2050);
    expect(calls).toEqual([]);
  });

  test('taps on Score, Aim and the tray; a swipe on the tray; a long press on the chat log; MENU and the radar are left alone', () => {
    const { calls, recognizer } = setup();
    recognizer.down(1, 250, 20, 0);
    recognizer.up(1, 252, 20, 80);
    recognizer.down(2, 100, 370, 100);
    recognizer.up(2, 100, 370, 150);
    recognizer.down(3, 500, 360, 200);
    recognizer.up(3, 503, 362, 260);
    recognizer.down(4, 500, 360, 300);
    recognizer.up(4, 540, 362, 400);
    recognizer.down(5, 100, 310, 500);
    recognizer.expire(900);
    expect(calls.at(-1)).not.toBe(`long ${String(ZONE.chat)}`);
    recognizer.expire(1001);
    recognizer.up(5, 100, 310, 1200);
    recognizer.down(6, 720, 50, 1300);
    recognizer.up(6, 720, 50, 1350);
    recognizer.down(7, 790, 70, 1400);
    recognizer.move(7, 690, 70);
    recognizer.up(7, 690, 70, 1500);
    expect(calls).toEqual([
      `tap ${String(ZONE.score)}`,
      `tap ${String(ZONE.aim)}`,
      `tap ${String(ZONE.inventory)}`,
      `swipe ${String(ZONE.inventory)} 1`,
      `long ${String(ZONE.chat)}`
    ]);
  });

  test('reset drops every finger and what it held', () => {
    const { axes, calls, recognizer } = setup();
    recognizer.down(1, STICK.x, STICK.y, 0);
    recognizer.move(1, STICK.x + 80, STICK.y);
    recognizer.down(2, 792, 184, 0);
    recognizer.reset();
    expect(axes.at(-1)).toEqual([0, 0]);
    expect(calls).toContain('fire false');
    expect(calls).toContain('stick hide');
  });
});
