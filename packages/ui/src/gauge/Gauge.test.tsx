// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/components.md#animation
// INV-UI-001
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  leakedTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import {
  gaugeFillPaintRecipe,
  gaugeFillRecipe,
  type GaugePattern,
  gaugeRecipe,
  gaugeTrackRecipe
} from './gauge.recipe.ts';
import { Gauge, GaugeFill, GaugeTrack } from './Gauge.tsx';

/**
 * Renders a gauge whose value the test drives.
 * @param options the gauge's props
 * @param options.duration the fill's tween duration
 * @param options.max the range's top
 * @param options.min the range's bottom
 * @param options.pattern the look
 * @param options.value the starting value
 * @returns the value setter and the parts
 */
const renderGauge = (
  options: {
    readonly duration?: number;
    readonly max?: number;
    readonly min?: number;
    readonly pattern?: GaugePattern;
    readonly value?: number;
  } = {}
) => {
  const [value, setValue] = createSignal(options.value ?? 20);
  const view = renderGame(() => (
    <Gauge
      aria-label="Team balance"
      max={options.max}
      min={options.min}
      pattern={options.pattern}
      value={value()}
    >
      <GaugeTrack>
        <GaugeFill duration={options.duration} />
      </GaugeTrack>
    </Gauge>
  ));
  const meter = screen.getByRole('meter', { name: 'Team balance' });
  const track = meter.querySelector<HTMLElement>('[data-slot="meter-track"]');
  const fill = meter.querySelector<HTMLElement>(
    '[data-slot="meter-indicator"]'
  );
  if (track === null || fill === null)
    throw new Error('the gauge has no track or fill');
  /**
   * The fill window's fraction, as the CSS reads it.
   * @returns the fraction
   */
  const fraction = (): number =>
    Number(fill.style.getPropertyValue('--gui-gauge-fraction'));
  return { fill, fraction, meter, setValue, track, view };
};

describe('Gauge', () => {
  test('a meter named by aria-label, with its range and value text', async () => {
    const { meter, view } = renderGauge({ value: 30 });
    expect(meter).toHaveAttribute('aria-valuemin', '0');
    expect(meter).toHaveAttribute('aria-valuemax', '100');
    expect(meter).toHaveAttribute('aria-valuenow', '30');
    expect(meter).toHaveAttribute('aria-valuetext', '30%');
    expect(meter.className).toBe(gaugeRecipe({}));
    expectVariantAttributes(meter);
    await checkAccessibility(view.container);
  });

  test('the fill window sits at the value fraction in the first paint; the paint inside is hidden', () => {
    const { fill, fraction } = renderGauge({ max: 10, min: 0, value: 4 });
    expect(fraction()).toBe(0.4);
    expect(fill.className).toBe(gaugeFillRecipe({}));
    const paint = fill.firstElementChild;
    expect(paint).toHaveAttribute('aria-hidden', 'true');
    expect(paint?.className).toBe(gaugeFillPaintRecipe({ pattern: 'stripes' }));
  });

  test('a value past the range clamps the reading and the fill', () => {
    const { fraction, meter } = renderGauge({ max: 10, min: 0, value: 12 });
    expect(meter).toHaveAttribute('aria-valuenow', '10');
    expect(fraction()).toBe(1);
  });

  test('each pattern reaches the track and the paint', () => {
    for (const pattern of ['avatar', 'cargo', 'meter', 'stripes'] as const) {
      const { fill, track, view } = renderGauge({ pattern });
      expect(track.className).toBe(gaugeTrackRecipe({ pattern }));
      expect(fill.firstElementChild?.className).toBe(
        gaugeFillPaintRecipe({ pattern })
      );
      view.unmount();
    }
  });

  test('duration 0 (the original swap): a new value lands at once, no tween runs', () => {
    const { fraction, meter, setValue } = renderGauge({ value: 20 });
    setValue(80);
    flush();
    expect(meter).toHaveAttribute('aria-valuenow', '80');
    expect(fraction()).toBe(0.8);
    expect(runningTweens()).toBe(0);
  });

  test('INV-UI-001: a tween moves between the two values only, forward, and settles on the new one', () => {
    const { fraction, setValue } = renderGauge({ duration: 100, value: 20 });
    setValue(80);
    flush();
    expect(runningTweens()).toBeGreaterThan(0);
    const seen: number[] = [];
    for (let step = 0; step < 4; step += 1) {
      advanceTweens(17);
      seen.push(fraction());
    }
    for (const value of seen) {
      expect(value).toBeGreaterThanOrEqual(0.2);
      expect(value).toBeLessThanOrEqual(0.8);
    }
    expect(seen.some((value) => value > 0.2 && value < 0.8)).toBe(true);
    expect(seen).toEqual(seen.toSorted((a, b) => a - b));
    settleTweens();
    expect(fraction()).toBe(0.8);
    expect(runningTweens()).toBe(0);
  });

  test('unmounting mid-tween cancels it: no frame is left asking to run', () => {
    const { setValue, view } = renderGauge({ duration: 500, value: 20 });
    setValue(90);
    flush();
    advanceTweens(17);
    expect(runningTweens()).toBeGreaterThan(0);
    view.unmount();
    expect(leakedTweens()).toBe(0);
  });

  test('preset, theme and a caller class pass through every part', () => {
    renderGame(() => (
      <Gauge
        aria-label="Power"
        class="h-4"
        preset="modern"
        theme="original"
        value={50}
      >
        <GaugeTrack class="rounded-none" preset="modern" theme="original">
          <GaugeFill class="opacity-90" preset="modern" theme="original" />
        </GaugeTrack>
      </Gauge>
    ));
    const meter = screen.getByRole('meter', { name: 'Power' });
    expect(meter.className).toBe(
      gaugeRecipe({ class: 'h-4', preset: 'modern', theme: 'original' })
    );
    for (const slot of ['meter', 'meter-track', 'meter-indicator']) {
      const part =
        slot === 'meter' ? meter : meter.querySelector(`[data-slot="${slot}"]`);
      if (part === null) throw new Error(`no ${slot}`);
      expectVariantAttributes(part, 'modern', 'original');
    }
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Gauge.cases.tsx', import.meta.url))
    ).toEqual(['clamped', 'meter', 'stripes']);
  });
});
