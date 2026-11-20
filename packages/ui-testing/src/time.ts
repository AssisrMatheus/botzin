// spec: docs/specs/ui/testing.md#tween-time
// Tween time under the test's control. Components animate through anime.js (`@botzin/ui/motion`): its JavaScript engine
// ticks on `requestAnimationFrame` with `Date.now` as its clock (it keeps both functions from when it loads), and its
// WAAPI path calls `Element.animate`, which jsdom does not have (and a browser runs on its own clock). Here both run on
// one test clock instead: `requestAnimationFrame` queues its callback until the test advances, `advanceTweens(ms)` moves
// `Date.now` (replaced, plus `setSystemTime` for `new Date()`) and runs the frame, and `Element.animate` is a small Web
// Animations model on the same clock that interpolates its two keyframes with the animation's easing and writes them on
// `commitStyles` and at the end (`fill: forwards`). No real timer drives a tween, so it settles exactly when the test
// says. The DOM preload installs the clock before any component module loads; nothing here imports anime.js, so the
// engine it drives is the one the components use, whichever copy that is.
import { setSystemTime } from 'bun:test';

import { easingOf } from './easing.ts';

/** The fixed wall-clock time every test starts from (2026-01-01T00:00:00Z), so runs repeat. */
const EPOCH = Date.UTC(2026, 0, 1);

/** The test clock's milliseconds since `EPOCH`. */
let clock = 0;

/** The animations the WAAPI model has started and not yet finished or cancelled. */
const playing = new Set<FakeAnimation>();

/** Frame callbacks queued by `requestAnimationFrame`, by id, until the test advances the clock. */
const frames = new Map<number, FrameRequestCallback>();

/** The id the next `requestAnimationFrame` returns. */
let nextFrame = 1;

/** `Element.animate`'s options, as far as anime.js passes them. */
type AnimateOptions = {
  readonly delay?: number;
  readonly direction?: string;
  readonly duration?: number;
  readonly easing?: string;
  readonly iterations?: number;
};

/** The model of one `Element.animate` call: two keyframes per property, one timing, the test clock. */
type FakeAnimation = {
  cancel: () => void;
  commitStyles: () => void;
  currentTime: null | number;
  effect: {
    getComputedTiming: () => { endTime: number; progress: null | number };
  };
  finish: () => void;
  readonly finished: Promise<FakeAnimation>;
  onfinish: ((event: Event) => void) | null;
  pause: () => void;
  play: () => void;
  playbackRate: number;
  playState: 'finished' | 'idle' | 'paused' | 'running';
};

/** A keyframe value, as anime.js writes it (`'0.5'`, `'12px'`, `'translateX(4px)'`). */
type FrameValue = number | string;

/**
 * Splits a keyframe value into its numbers and the text around them, so two values of one shape interpolate.
 * @param value the keyframe value
 * @returns the numbers and the text between them
 */
const parts = (
  value: FrameValue
): {
  readonly numbers: readonly number[];
  readonly text: readonly string[];
} => {
  const source = String(value);
  const numbers = [...source.matchAll(/-?\d*\.?\d+(?:e-?\d+)?/gu)].map(
    (match) => Number(match[0])
  );
  return { numbers, text: source.split(/-?\d*\.?\d+(?:e-?\d+)?/u) };
};

/**
 * The value between two keyframe values at an eased progress: every number interpolated, the text kept.
 * @param from the first keyframe's value
 * @param to the last keyframe's value
 * @param eased the eased progress, 0 to 1
 * @returns the value
 */
export const interpolateFrame = (
  from: FrameValue,
  to: FrameValue,
  eased: number
): string => {
  const a = parts(from);
  const b = parts(to);
  if (a.numbers.length !== b.numbers.length)
    return String(eased < 1 ? from : to);
  return b.text
    .map((text, index) => {
      const start = a.numbers[index];
      const end = b.numbers[index];
      return start === undefined || end === undefined
        ? text
        : `${text}${String(start + (end - start) * eased)}`;
    })
    .join('');
};

/**
 * The first and last keyframe of each property, from either keyframe form `Element.animate` takes.
 * @param keyframes the keyframes
 * @returns property to its two values
 */
const endFrames = (
  keyframes: unknown
): ReadonlyMap<string, readonly [FrameValue, FrameValue]> => {
  const frames = new Map<string, readonly [FrameValue, FrameValue]>();
  const skip = new Set(['composite', 'easing', 'offset']);
  if (Array.isArray(keyframes)) {
    const list = keyframes as readonly Record<string, FrameValue>[];
    const first = list[0] ?? {};
    const last = list.at(-1) ?? {};
    for (const key of Object.keys(last)) {
      if (skip.has(key)) continue;
      const end = last[key];
      if (end !== undefined) frames.set(key, [first[key] ?? end, end]);
    }
    return frames;
  }
  for (const [key, value] of Object.entries(
    (keyframes ?? {}) as Record<string, FrameValue | readonly FrameValue[]>
  )) {
    if (skip.has(key)) continue;
    const list = Array.isArray(value)
      ? (value as readonly FrameValue[])
      : [value as FrameValue];
    const first = list[0];
    const last = list.at(-1);
    if (first !== undefined && last !== undefined)
      frames.set(key, [first, last]);
  }
  return frames;
};

/**
 * Writes one property on an element's inline style (`--custom` properties through `setProperty`).
 * @param element the element
 * @param property the property, camel case or custom
 * @param value the value
 */
const writeStyle = (
  element: HTMLElement,
  property: string,
  value: string
): void => {
  if (property.startsWith('--')) element.style.setProperty(property, value);
  else (element.style as unknown as Record<string, string>)[property] = value;
};

/**
 * The model behind `Element.prototype.animate`.
 * @param element the animated element
 * @param keyframes the keyframes
 * @param options the timing, or a duration
 * @returns an animation driven by the test clock
 */
const fakeAnimate = (
  element: HTMLElement,
  keyframes: unknown,
  options: AnimateOptions | number | undefined
): FakeAnimation => {
  const timing =
    typeof options === 'number' ? { duration: options } : (options ?? {});
  const duration = Math.max(0, timing.duration ?? 0);
  const iterations = timing.iterations ?? 1;
  const delay = timing.delay ?? 0;
  const alternate = (timing.direction ?? 'normal').startsWith('alternate');
  const ease = easingOf(timing.easing ?? 'linear');
  const frames = endFrames(keyframes);
  const endTime = delay + duration * iterations;
  let startedAt: null | number = clock;
  let heldTime: null | number = null;
  /** Resolves `finished`; replaced by the promise's own resolver below. */
  let resolveFinished: (animation: FakeAnimation) => void = () => undefined;
  const finished = new Promise<FakeAnimation>((resolve) => {
    resolveFinished = resolve;
  });
  /**
   * The local time: the clock since start while running, the held time while paused or finished.
   * @returns milliseconds since the animation started, or null when idle
   */
  const localTime = (): null | number =>
    heldTime ??
    (startedAt === null ? null : (clock - startedAt) * animation.playbackRate);
  /**
   * The eased progress at a local time, for the current iteration and direction.
   * @param time the local time
   * @returns 0 to 1
   */
  const easedAt = (time: number): number => {
    if (duration === 0) return 1;
    const active = Math.min(Math.max(time - delay, 0), duration * iterations);
    const iteration = Math.min(Math.floor(active / duration), iterations - 1);
    const within = active / duration - iteration;
    const forward = !alternate || iteration % 2 === 0;
    return ease(forward ? within : 1 - within);
  };
  /**
   * Writes every property's value at a local time.
   * @param time the local time
   */
  const apply = (time: number): void => {
    const eased = easedAt(time);
    for (const [property, [from, to]] of frames) {
      writeStyle(element, property, interpolateFrame(from, to, eased));
    }
  };
  const animation: FakeAnimation = {
    /** Stops without writing anything; the element keeps its inline style. */
    cancel: () => {
      startedAt = null;
      heldTime = null;
      animation.playState = 'idle';
      playing.delete(animation);
    },
    /** Writes the current values on the element's inline style. */
    commitStyles: () => {
      const time = localTime();
      if (time !== null) apply(time);
    },
    /**
     * The local time, as `Animation.currentTime` reads it.
     * @returns milliseconds, or null when idle
     */
    get currentTime() {
      return localTime();
    },
    /**
     * Seeks to a local time.
     * @param time milliseconds; null is ignored
     */
    set currentTime(time: null | number) {
      if (time === null) return;
      if (heldTime === null) startedAt = clock - time / animation.playbackRate;
      else heldTime = time;
    },
    effect: {
      /**
       * The timing the animation was started with.
       * @returns its end time and current progress
       */
      getComputedTiming: () => {
        const time = localTime();
        return { endTime, progress: time === null ? null : easedAt(time) };
      }
    },
    /** Jumps to the end, writes the end values (`fill: forwards`) and resolves `finished`. */
    finish: () => {
      if (animation.playState === 'idle' || animation.playState === 'finished')
        return;
      heldTime = endTime;
      apply(endTime);
      animation.playState = 'finished';
      playing.delete(animation);
      animation.onfinish?.(new Event('finish'));
      resolveFinished(animation);
    },
    finished,
    onfinish: null,
    /** Holds the current time. */
    pause: () => {
      heldTime = localTime() ?? 0;
      animation.playState = 'paused';
    },
    /** Runs from the held time, or from the start after the end or a cancel. */
    play: () => {
      const from =
        animation.playState === 'finished' ? 0 : (heldTime ?? localTime() ?? 0);
      startedAt = clock - from / animation.playbackRate;
      heldTime = null;
      animation.playState = 'running';
      playing.add(animation);
    },
    playbackRate: 1,
    playState: 'running'
  };
  playing.add(animation);
  return animation;
};

/**
 * Advances the WAAPI model to the clock: finishes each animation whose end time has passed.
 */
const tickAnimations = (): void => {
  for (const animation of [...playing]) {
    const time = animation.currentTime;
    if (animation.playState === 'running' && time !== null) {
      const end = animation.effect.getComputedTiming().endTime;
      if (Number.isFinite(end) && time >= end) animation.finish();
    }
  }
};

/**
 * Puts tween time under the test's control: `Date.now` on the test clock, `requestAnimationFrame` queued until the test
 * advances, and `Element.animate` on the WAAPI model. The DOM preload calls it once, before any component loads.
 */
export const installTweenClock = (): void => {
  setSystemTime(new Date(EPOCH));
  // WHY: anime.js keeps the `Date.now` it finds when it loads (`const now = Date.now`) and starts its engine clock from
  // it at import. Bun 1.4.5 restores the real system time once the tests start (1.4.3 kept a preload's
  // `setSystemTime`), so a component module imported at a test file's top level would start the engine on the wall
  // clock, ahead of the test clock, and the engine would never tick. Replacing the function itself keeps every reader
  // on the test clock under either behaviour.
  /**
   * The test clock as epoch milliseconds.
   * @returns `EPOCH` plus the milliseconds the tests advanced
   */
  Date.now = (): number => EPOCH + clock;
  /**
   * Queues a frame callback until the test advances the clock.
   * @param callback the callback
   * @returns its id
   */
  globalThis.requestAnimationFrame = (
    callback: FrameRequestCallback
  ): number => {
    const id = nextFrame;
    nextFrame += 1;
    frames.set(id, callback);
    return id;
  };
  /**
   * Forgets a queued frame callback.
   * @param id its id
   */
  globalThis.cancelAnimationFrame = (id: number): void => {
    frames.delete(id);
  };
  /**
   * Starts an animation on the WAAPI model, driven by the test clock.
   * @param keyframes the keyframes
   * @param options the timing, or a duration
   * @returns the animation
   */
  Element.prototype.animate = function animate(
    this: Element,
    keyframes: Keyframe[] | null | PropertyIndexedKeyframes,
    options?: KeyframeAnimationOptions | number
  ) {
    return fakeAnimate(
      this as HTMLElement,
      keyframes,
      options as AnimateOptions
    ) as unknown as Animation;
  };
};

/**
 * Puts `new Date()` back on the test clock. The DOM preload calls it before each test: Bun 1.4.5 restores the real system
 * time between tests (1.4.3 kept a `setSystemTime` made in a preload); `Date.now` itself is replaced and needs no help.
 */
export const resumeTweenClock = (): void => {
  setSystemTime(new Date(EPOCH + clock));
};

/**
 * Moves the test clock and runs one animation frame `ms` later: the frame callbacks queued so far (those they queue
 * wait for the next advance), then the WAAPI animations whose end has passed.
 * @param ms milliseconds to advance, at least 0
 */
export const advanceTweens = (ms: number): void => {
  clock += Math.max(0, ms);
  setSystemTime(new Date(EPOCH + clock));
  const due = [...frames];
  frames.clear();
  for (const [, callback] of due) callback(clock);
  tickAnimations();
};

/**
 * The tweens still running: queued animation frames (anime.js's engine asks for one while any tween it runs is alive)
 * and WAAPI animations neither finished nor cancelled.
 * @returns how many
 */
export const runningTweens = (): number => {
  let count = frames.size;
  for (const animation of playing)
    if (animation.playState === 'running') count += 1;
  return count;
};

/** One 60 Hz frame, in milliseconds. */
const FRAME = 17;

/**
 * The tweens still alive after two more frames: anime.js removes a cancelled tween on its next tick and stops asking
 * for frames on the tick after, so what remains is a tween nobody cancelled. The DOM preload calls it after each test,
 * once everything is unmounted.
 * @returns how many tweens outlived their component
 */
export const leakedTweens = (): number => {
  advanceTweens(FRAME);
  advanceTweens(FRAME);
  return runningTweens();
};

/**
 * Advances in frame steps (17 ms) until no tween runs, so every tween lands on its end state.
 * @param limit the most milliseconds to advance before failing (a looping tween never settles)
 */
export const settleTweens = (limit = 60_000): void => {
  for (let spent = 0; runningTweens() > 0; spent += FRAME) {
    if (spent >= limit) {
      throw new Error(
        `tweens still running after ${String(limit)} ms: a looping tween never settles, advance it with advanceTweens`
      );
    }
    advanceTweens(FRAME);
  }
};

/**
 * Forgets every queued frame and WAAPI animation and moves the clock to the next whole second; the DOM preload calls it
 * after each test.
 */
export const resetTweenClock = (): void => {
  for (const animation of [...playing]) animation.cancel();
  frames.clear();
  // WHY: the clock never runs backwards (anime.js keeps its last tick time across tests, and a clock behind it would
  // stall its engine); it jumps to the next whole second, a multiple of anime.js's 120 fps frame grid, so every test
  // starts on the same frame phase and its tween values do not depend on the tests before it.
  clock = Math.ceil((clock + 1) / 1000) * 1000;
  setSystemTime(new Date(EPOCH + clock));
};
