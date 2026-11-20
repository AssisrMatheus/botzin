// spec: docs/specs/ui/components.md#animation
// The one tween helper every component animates with (owner, T-403: anime.js throughout, the original's easing and
// timing, tweening between states only). `tween` runs one plan from `tween-plan.ts` on an element and returns a handle
// whose `cancel` stops it where it is; `createTweens` is the Solid primitive a component calls once in its body, and
// every tween it starts is cancelled when the component's owner is disposed. Call either from an effect's apply, an
// `onSettled` callback or a handler: never on the server, never in a component body.
import { animate, set, waapi } from 'animejs';
import { onCleanup } from 'solid-js';

import { cssEasing, easingFunction, type TweenEase } from './eases.ts';
import { formatValue, planTween, type TweenSpec } from './tween-plan.ts';

/** A running (or finished) tween. */
export type TweenHandle = {
  /** Stops the tween where it is; the element keeps the value it reached. Safe to call twice or after the end. */
  readonly cancel: () => void;
};

/** A handle that has nothing to stop. */
const DONE: TweenHandle = {
  /** Nothing runs, so nothing stops. */
  cancel: () => undefined
};

/**
 * Runs one tween on an element.
 * @param target the element whose property animates
 * @param spec the tween
 * @returns a handle that cancels it
 */
export const tween = (target: HTMLElement, spec: TweenSpec): TweenHandle => {
  const plan = planTween(spec);
  if (plan.kind === 'set') {
    set(target, { [spec.property]: plan.value });
    return DONE;
  }
  const ease = spec.ease ?? 'linear';
  const values = [
    formatValue(spec.from, spec.unit),
    formatValue(spec.to, spec.unit)
  ];
  const loop = spec.loop ?? false;
  const alternate = spec.alternate ?? false;
  if (plan.engine === 'waapi') {
    const running = waapi.animate(target, {
      alternate,
      duration: spec.duration,
      ease: cssEasing(ease),
      loop,
      [spec.property]: values
    });
    return {
      /** Keeps the value reached, then stops the WAAPI animation. */
      cancel: () => {
        running.commitStyles();
        running.cancel();
      }
    };
  }
  const running = animate(target, {
    alternate,
    duration: spec.duration,
    ease: easingFunction(ease),
    loop,
    [spec.property]: values
  });
  return {
    /** Stops the JavaScript animation; the element keeps the value it reached. */
    cancel: () => {
      running.cancel();
    }
  };
};

/**
 * A tween starter owned by the calling component: every tween it starts is cancelled when the owner is disposed, and
 * starting a tween on a property cancels the one already running on that property of that element.
 * @returns a function with the signature of `tween`
 */
export const createTweens = (): ((
  target: HTMLElement,
  spec: TweenSpec
) => TweenHandle) => {
  const running = new Map<string, TweenHandle>();
  const keys = new WeakMap<HTMLElement, number>();
  let nextKey = 0;
  /**
   * The map key of one property of one element.
   * @param target the element
   * @param property the property
   * @returns a key unique to the pair
   */
  const keyOf = (target: HTMLElement, property: string): string => {
    let id = keys.get(target);
    if (id === undefined) {
      id = nextKey;
      nextKey += 1;
      keys.set(target, id);
    }
    return `${String(id)}:${property}`;
  };
  onCleanup(() => {
    for (const handle of running.values()) handle.cancel();
    running.clear();
  });
  return (target, spec) => {
    const key = keyOf(target, spec.property);
    running.get(key)?.cancel();
    const handle = tween(target, spec);
    running.set(key, handle);
    return {
      /** Stops the tween and forgets it. */
      cancel: () => {
        handle.cancel();
        if (running.get(key) === handle) running.delete(key);
      }
    };
  };
};

/** A number tweened outside the DOM, for text a component writes from it (a countdown). */
export type ValueTweenSpec = {
  /** Milliseconds; 0 or less writes `to` at once. */
  readonly duration: number;
  /** The easing (default `linear`, the original's timing). */
  readonly ease?: TweenEase;
  readonly from: number;
  readonly to: number;
};

/**
 * Tweens a number from one known state to another and hands each value to `write`, clamped between the two
 * (INV-UI-001): for a value the component shows as text, such as the turn clock's seconds. Runs on anime.js's
 * JavaScript engine; call it from an effect's apply, `onSettled` or a handler, never on the server.
 * @param spec the two states, the duration and the easing
 * @param write receives the value at every frame, `from` first and `to` last
 * @returns a handle that stops the tween where it is
 */
export const tweenValue = (
  spec: ValueTweenSpec,
  write: (value: number) => void
): TweenHandle => {
  if (!(spec.duration > 0) || spec.from === spec.to) {
    write(spec.to);
    return DONE;
  }
  const low = Math.min(spec.from, spec.to);
  const high = Math.max(spec.from, spec.to);
  const state = { value: spec.from };
  write(spec.from);
  const running = animate(state, {
    duration: spec.duration,
    ease: easingFunction(spec.ease ?? 'linear'),
    /** The last frame lands exactly on `to`. */
    onComplete: () => {
      write(spec.to);
    },
    /** Each frame's value, held between the two states. */
    onUpdate: () => {
      write(Math.min(high, Math.max(low, state.value)));
    },
    value: [spec.from, spec.to]
  });
  return {
    /** Stops the tween; the last value written stays. */
    cancel: () => {
      running.cancel();
    }
  };
};
