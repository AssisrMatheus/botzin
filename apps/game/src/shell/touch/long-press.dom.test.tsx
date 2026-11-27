// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test
} from 'bun:test';

import {
  titledAncestor,
  tooltipPosition,
  watchLongPressTitles
} from './long-press.ts';

/** Timers the hold scheduled, run by the test instead of the wall clock. */
let timers: (() => void)[] = [];
let timerSpy: Mock<typeof window.setTimeout> | undefined;

beforeEach(() => {
  timers = [];
  timerSpy = spyOn(window, 'setTimeout').mockImplementation(((
    callback: () => void
  ) => {
    timers.push(callback);
    return timers.length;
  }) as typeof window.setTimeout);
});

afterEach(() => {
  timerSpy?.mockRestore();
  document.body.replaceChildren();
});

/** Runs every timer the hold has scheduled so far (the 500 ms hold elapsing). */
const elapse = () => {
  const due = timers;
  timers = [];
  for (const run of due) run();
};

/** Mounts a stage with a titled button holding an icon, and an untitled button. */
const mountStage = () => {
  const stage = document.createElement('div');
  const titled = document.createElement('button');
  titled.title = 'Edit nickname';
  const icon = document.createElement('span');
  titled.append(icon);
  const plain = document.createElement('button');
  stage.append(titled, plain);
  document.body.append(stage);
  return { icon, plain, stage, titled };
};

/** Dispatches a pointer event of one type at a target. */
const pointer = (
  target: EventTarget,
  type: string,
  pointerType: string,
  at = 10
) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      clientX: at,
      clientY: at,
      isPrimary: true,
      pointerId: 1,
      pointerType
    })
  );

/** The visible tooltip, or null. */
const shownTooltip = () =>
  document.querySelector<HTMLElement>('[role="tooltip"]:not([hidden])');

describe('long-press titles', () => {
  test('a finger held on a titled control shows its title until it lifts', () => {
    const { icon, stage } = mountStage();
    const stop = watchLongPressTitles(stage);
    pointer(icon, 'pointerdown', 'touch');
    expect(shownTooltip()).toBeNull();
    elapse();
    expect(shownTooltip()?.textContent).toBe('Edit nickname');
    pointer(icon, 'pointerup', 'touch');
    expect(shownTooltip()).toBeNull();
    stop();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  test('a mouse press, an untitled control and a finger that moves away show nothing', () => {
    const { icon, plain, stage } = mountStage();
    const stop = watchLongPressTitles(stage);
    pointer(icon, 'pointerdown', 'mouse');
    elapse();
    expect(shownTooltip()).toBeNull();
    pointer(icon, 'pointerup', 'mouse');

    pointer(plain, 'pointerdown', 'touch');
    elapse();
    expect(shownTooltip()).toBeNull();
    pointer(plain, 'pointerup', 'touch');

    pointer(icon, 'pointerdown', 'touch');
    pointer(icon, 'pointermove', 'touch', 40);
    elapse();
    expect(shownTooltip()).toBeNull();
    stop();
  });

  test('titledAncestor stays inside the stage and skips blank titles', () => {
    const { icon, plain, stage, titled } = mountStage();
    expect(titledAncestor(icon, stage)).toBe(titled);
    expect(titledAncestor(plain, stage)).toBeNull();
    plain.title = '   ';
    expect(titledAncestor(plain, stage)).toBeNull();
    const outside = document.createElement('span');
    outside.title = 'outside';
    document.body.append(outside);
    expect(titledAncestor(outside, stage)).toBeNull();
  });
});

describe('tooltip position', () => {
  const viewport = { height: 390, width: 844 };
  const size = { height: 20, width: 100 };

  test('centres above the control', () => {
    expect(
      tooltipPosition(
        { bottom: 120, height: 20, left: 300, top: 100, width: 40 },
        size,
        viewport
      )
    ).toEqual({ left: 270, top: 72 });
  });

  test('goes below a control at the top and stays inside the edges', () => {
    expect(
      tooltipPosition(
        { bottom: 30, height: 20, left: 0, top: 10, width: 20 },
        size,
        viewport
      )
    ).toEqual({ left: 8, top: 38 });
    expect(
      tooltipPosition(
        { bottom: 120, height: 20, left: 830, top: 100, width: 14 },
        size,
        viewport
      ).left
    ).toBe(736);
  });
});
