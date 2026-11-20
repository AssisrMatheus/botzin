// spec: docs/specs/ui/testing.md#tween-time
// spec: docs/specs/ui/components.md#animation
// INV-UI-001
// The tween helper on the test DOM, on both engines, under the test clock: what a component sees when it calls
// `tween` or `createTweens`.
import {
  advanceTweens,
  leakedTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createRoot } from 'solid-js';

import { createTweens, tween } from './tween.ts';

/**
 * A fresh element in the document.
 * @returns the element
 */
const element = (): HTMLElement => {
  const node = document.createElement('div');
  document.body.append(node);
  return node;
};

/**
 * One inline style property as a number.
 * @param node the element
 * @param property the property
 * @returns its value
 */
const read = (node: HTMLElement, property: string): number =>
  Number.parseFloat(node.style.getPropertyValue(property));

describe('tween', () => {
  test('a custom property runs on the JavaScript engine, stays between the states and lands on the end', () => {
    const node = element();
    tween(node, { duration: 100, from: 0, property: '--x', to: 1 });
    expect(runningTweens()).toBeGreaterThan(0);
    const seen: number[] = [];
    for (let step = 0; step < 4; step += 1) {
      advanceTweens(17);
      seen.push(read(node, '--x'));
    }
    expect(seen.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(seen.some((value) => value > 0 && value < 1)).toBe(true);
    settleTweens();
    expect(read(node, '--x')).toBe(1);
    expect(runningTweens()).toBe(0);
    node.remove();
  });

  test('opacity runs on the Web Animations API, lands on the end; a cancel keeps the value reached', () => {
    const node = element();
    tween(node, { duration: 100, from: 0, property: 'opacity', to: 1 });
    settleTweens();
    expect(read(node, 'opacity')).toBe(1);
    const handle = tween(node, {
      duration: 100,
      from: 1,
      property: 'opacity',
      to: 0
    });
    advanceTweens(50);
    handle.cancel();
    const kept = read(node, 'opacity');
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(1);
    advanceTweens(100);
    expect(read(node, 'opacity')).toBe(kept);
    expect(runningTweens()).toBe(0);
    node.remove();
  });

  test('duration 0 (the Classic swap) sets the end state at once and runs nothing', () => {
    const node = element();
    tween(node, { duration: 0, from: 0, property: '--x', to: 3, unit: 'px' });
    expect(node.style.getPropertyValue('--x')).toBe('3px');
    expect(runningTweens()).toBe(0);
    node.remove();
  });

  test('a ping-pong loop stays between its two states for many cycles until cancelled', () => {
    const node = element();
    const handle = tween(node, {
      alternate: true,
      duration: 50,
      from: 0.25,
      loop: true,
      property: '--power',
      to: 0.75
    });
    for (let step = 0; step < 30; step += 1) {
      advanceTweens(17);
      const value = read(node, '--power');
      expect(value).toBeGreaterThanOrEqual(0.25);
      expect(value).toBeLessThanOrEqual(0.75);
    }
    expect(runningTweens()).toBeGreaterThan(0);
    handle.cancel();
    expect(leakedTweens()).toBe(0);
    node.remove();
  });
});

describe('createTweens', () => {
  test('a new tween on a property replaces the running one; disposing the owner cancels all', () => {
    const node = element();
    createRoot((dispose) => {
      const start = createTweens();
      start(node, { duration: 1000, from: 0, property: '--a', to: 1 });
      start(node, { duration: 1000, from: 0, property: '--b', to: 1 });
      start(node, { duration: 1000, from: 1, property: '--a', to: 0 });
      advanceTweens(500);
      expect(read(node, '--a')).toBeLessThan(1);
      expect(read(node, '--a')).toBeGreaterThan(0);
      dispose();
    });
    expect(leakedTweens()).toBe(0);
    node.remove();
  });
});
