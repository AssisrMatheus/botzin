// spec: docs/specs/ui/components.md#animation
// The one tween helper every component animates with (owner, T-403: anime.js throughout, the original's easing and
// timing, tweening between states only). `tween` runs one plan from `tween-plan.ts` on an element and returns a handle
// whose `cancel` stops it where it is; `createTweens` is the Solid primitive a component calls once in its body, and
// every tween it starts is cancelled when the component's owner is disposed. Call either from an effect's apply, an
// `onSettled` callback or a handler: never on the server, never in a component body.
import { animate, set, waapi } from 'animejs';
import { onCleanup } from 'solid-js';

import { cssEasing, easingFunction } from './eases.ts';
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
