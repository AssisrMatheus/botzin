import { describe, expect, test } from 'bun:test';

import { PUI_EASES, type TweenEase } from './eases.ts';
import {
  clamp01,
  formatValue,
  isCompositorProperty,
  planTween,
  valueAt
} from './tween-plan.ts';

const EASES: readonly TweenEase[] = [
  'linear',
  'state',
  ...(Object.keys(PUI_EASES) as TweenEase[])
];

// spec: docs/specs/ui/components.md#animation
describe('tween plan', () => {
  test('INV-UI-001: every value lies between the two states, for every easing and progress', () => {
    for (const ease of EASES) {
      for (let step = -4; step <= 24; step += 1) {
        const progress = step / 20;
        const up = valueAt(2, 10, ease, progress);
        const down = valueAt(10, 2, ease, progress);
        expect(up).toBeGreaterThanOrEqual(2);
        expect(up).toBeLessThanOrEqual(10);
        expect(down).toBeGreaterThanOrEqual(2);
        expect(down).toBeLessThanOrEqual(10);
      }
    }
  });

  test('linear interpolates; progress outside 0..1 holds the end states', () => {
    expect(valueAt(0, 10, 'linear', 0.25)).toBe(2.5);
    expect(valueAt(0, 10, 'linear', -1)).toBe(0);
    expect(valueAt(0, 10, 'linear', 3)).toBe(10);
    expect(valueAt(0, 10, 'linear', Number.NaN)).toBe(0);
  });

  test('a zero duration or an unchanged value sets the end state at once', () => {
    expect(
      planTween({ duration: 0, from: 0, property: 'opacity', to: 1 })
    ).toEqual({
      kind: 'set',
      value: '1'
    });
    expect(
      planTween({
        duration: 200,
        from: 4,
        property: '--gui-x',
        to: 4,
        unit: 'px'
      })
    ).toEqual({ kind: 'set', value: '4px' });
  });

  test('a looping tween of an unchanged value still animates (it is a no-op loop)', () => {
    const plan = planTween({
      duration: 200,
      from: 1,
      loop: true,
      property: 'opacity',
      to: 1
    });
    expect(plan.kind).toBe('animate');
  });

  test('compositor properties run on WAAPI, everything else on the JavaScript engine', () => {
    const spec = { duration: 100, from: 0, to: 1 };
    expect(planTween({ ...spec, property: 'opacity' })).toMatchObject({
      engine: 'waapi'
    });
    expect(planTween({ ...spec, property: 'translateX' })).toMatchObject({
      engine: 'waapi'
    });
    expect(
      planTween({ ...spec, property: '--gui-gauge-fraction' })
    ).toMatchObject({
      engine: 'js'
    });
    expect(isCompositorProperty('width')).toBe(false);
  });

  test('helpers', () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(formatValue(12, 'px')).toBe('12px');
    expect(formatValue(0.5)).toBe('0.5');
  });
});
