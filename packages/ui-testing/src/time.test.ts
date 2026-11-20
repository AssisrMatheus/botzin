// spec: docs/specs/ui/testing.md#tween-time
import { describe, expect, test } from 'bun:test';

import { easingOf } from './easing.ts';
import {
  advanceTweens,
  interpolateFrame,
  leakedTweens,
  runningTweens,
  settleTweens
} from './time.ts';

describe('the tween clock', () => {
  test('requestAnimationFrame waits for the test to advance; Date.now moves with it', () => {
    const start = Date.now();
    let ran = 0;
    requestAnimationFrame(() => {
      ran += 1;
    });
    expect(ran).toBe(0);
    expect(runningTweens()).toBe(1);
    advanceTweens(17);
    expect(ran).toBe(1);
    expect(Date.now() - start).toBe(17);
    expect(runningTweens()).toBe(0);
  });

  test('a cancelled frame never runs', () => {
    let ran = false;
    const id = requestAnimationFrame(() => {
      ran = true;
    });
    cancelAnimationFrame(id);
    advanceTweens(17);
    expect(ran).toBe(false);
  });

  test('Element.animate follows the clock, writes the end with fill forwards and resolves finished', async () => {
    const node = document.createElement('div');
    document.body.append(node);
    const animation = node.animate(
      { opacity: ['0', '1'] },
      { duration: 100, easing: 'linear' }
    );
    advanceTweens(25);
    animation.commitStyles();
    expect(Number(node.style.opacity)).toBeCloseTo(0.25, 5);
    settleTweens();
    expect(node.style.opacity).toBe('1');
    expect(animation.playState).toBe('finished');
    expect(await animation.finished).toBe(animation);
    node.remove();
  });

  test('a running animation counts as a leak until cancelled', () => {
    const node = document.createElement('div');
    const animation = node.animate(
      { opacity: ['0', '1'] },
      { duration: 1000, iterations: Infinity }
    );
    expect(leakedTweens()).toBe(1);
    animation.cancel();
    expect(leakedTweens()).toBe(0);
  });

  test('a looping tween never settles: settleTweens fails instead of spinning', () => {
    const node = document.createElement('div');
    const animation = node.animate(
      { opacity: ['0', '1'] },
      { duration: 100, iterations: Infinity }
    );
    expect(() => {
      settleTweens(1000);
    }).toThrow(/never settles/u);
    animation.cancel();
  });
});

describe('interpolateFrame', () => {
  test('interpolates every number and keeps the text around them', () => {
    expect(interpolateFrame('0px', '10px', 0.5)).toBe('5px');
    expect(
      interpolateFrame('translate(0px, 4px)', 'translate(10px, 8px)', 0.25)
    ).toBe('translate(2.5px, 5px)');
  });

  test('values of different shapes swap at the end', () => {
    expect(interpolateFrame('auto', '10px', 0.5)).toBe('auto');
    expect(interpolateFrame('auto', '10px', 1)).toBe('10px');
  });
});

describe('easingOf', () => {
  test('linear, steps and the CSS keywords start at 0 and end at 1', () => {
    for (const name of [
      'linear',
      'ease',
      'ease-in',
      'ease-out',
      'ease-in-out',
      'steps(1, end)'
    ]) {
      const ease = easingOf(name);
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
    }
    expect(easingOf('linear')(0.3)).toBeCloseTo(0.3, 10);
    expect(easingOf('steps(1, end)')(0.99)).toBe(0);
  });

  test('a cubic Bézier matches its control points', () => {
    const ease = easingOf('cubic-bezier(0.25, 0.46, 0.45, 0.94)');
    expect(ease(0.5)).toBeGreaterThan(0.5);
    expect(easingOf('cubic-bezier(0, 0, 1, 1)')(0.4)).toBeCloseTo(0.4, 3);
  });
});
