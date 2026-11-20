// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
import {
  applyToAll,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  CLASSIC_RESOLVE,
  graphKeyOf,
  hasResolveStage,
  isTemporal,
  rcasStops,
  resolveRenderScale,
  resolveSetupOf
} from './resolve-setup.ts';

/** Resolves a choice over the classic background. */
const setupOf = (choice: Record<string, unknown>) => {
  const resolved = resolveSettings({ ...applyToAll('classic'), ...choice });

  if (resolved instanceof SettingsError) throw resolved;

  return resolveSetupOf(resolved.params);
};

describe('the resolve setup of a settings mix', () => {
  test('all-classic is the Classic setup: four samples, no stage, output size, no cap', () => {
    expect(setupOf({})).toEqual(CLASSIC_RESOLVE);
    expect(hasResolveStage(CLASSIC_RESOLVE)).toBe(false);
  });

  test('each Anti-aliasing level', () => {
    /** The setup at one Anti-aliasing level over all-classic. */
    const at = (level: string) => setupOf({ antiAliasing: level });

    expect(at('low')).toMatchObject({
      kind: 'none',
      msaaSamples: 4,
      upscale: 'fsr1'
    });
    expect(at('medium')).toMatchObject({
      kind: 'smaa',
      msaaSamples: 4,
      upscale: 'fsr1'
    });
    expect(at('high')).toMatchObject({
      kind: 'taau',
      msaaSamples: 0,
      upscale: 'none'
    });
    expect(at('ultra')).toMatchObject({
      kind: 'traa',
      msaaSamples: 0,
      upscale: 'none'
    });
    expect(isTemporal(at('high').kind) && isTemporal(at('ultra').kind)).toBe(
      true
    );
  });

  test('TRAA becomes TAAU below output size through the resolver rules, Auto and Fixed', () => {
    const auto = setupOf({ antiAliasing: 'ultra', dynamicResolution: true });
    const fixed = setupOf({ antiAliasing: 'ultra', targetResolution: 0.77 });

    expect(auto).toMatchObject({
      kind: 'taau',
      scaleMode: 'auto'
    });
    expect(fixed).toMatchObject({
      kind: 'taau',
      scale: 0.77,
      scaleMode: 'fixed'
    });
    expect(setupOf({ antiAliasing: 'ultra' })).toMatchObject({
      kind: 'traa',
      scaleMode: 'off'
    });
  });

  test('render-scale modes, sharpness and the frame cap', () => {
    expect(setupOf({ targetResolution: 0.6 })).toMatchObject({
      scale: 0.6,
      scaleMode: 'fixed'
    });
    expect(
      setupOf({ dynamicResolution: true, targetResolution: 0.6 })
    ).toMatchObject({ scaleMode: 'auto' });
    expect(setupOf({ resampleSharpness: 0.4 }).sharpness).toBe(0.4);
    expect(setupOf({ limitFps: true, targetFps: 90 })).toMatchObject({
      limitFps: true,
      targetFps: 90
    });
  });

  test('only the kind, the samples and the upscale rebuild the graph', () => {
    const base = setupOf({ antiAliasing: 'high' });

    expect(
      graphKeyOf(
        setupOf({
          antiAliasing: 'high',
          resampleSharpness: 0.9,
          targetResolution: 0.6
        })
      )
    ).toBe(graphKeyOf(base));
    expect(graphKeyOf(setupOf({ antiAliasing: 'ultra' }))).not.toBe(
      graphKeyOf(base)
    );
  });

  test("the RCAS amount is RCAS's linear constant: 0.8706 is 0.2 stops, 0 is none", () => {
    expect(rcasStops(1)).toBe(-0);
    expect(rcasStops(0.8706)).toBeCloseTo(0.2, 3);
    expect(2 ** -rcasStops(0)).toBeLessThan(1e-12);
  });
});

describe('resolveRenderScale (dynamic-resolution.md, oracle addition 4)', () => {
  test('off is scale 1 and no controller whatever the other fields hold', () => {
    expect(
      resolveRenderScale({ scale: 0.6, scaleMode: 'off', targetFps: 30 }, 60)
    ).toMatchObject({
      controller: false,
      scale: 1
    });
  });

  test('fixed is the clamped scale and no controller', () => {
    expect(
      resolveRenderScale({ scale: 0.3, scaleMode: 'fixed', targetFps: 60 }, 60)
    ).toMatchObject({
      controller: false,
      scale: 0.5
    });
  });

  test('auto at 60 on a 144 Hz display is a 14.2 ms budget; 120 on a 60 Hz display takes the 60 Hz budget', () => {
    expect(
      resolveRenderScale({ scale: 1, scaleMode: 'auto', targetFps: 60 }, 144)
        .budgetMs
    ).toBeCloseTo(14.17, 2);
    expect(
      resolveRenderScale({ scale: 1, scaleMode: 'auto', targetFps: 120 }, 60)
        .budgetMs
    ).toBeCloseTo(14.17, 2);
    expect(
      resolveRenderScale({ scale: 1, scaleMode: 'auto', targetFps: 60 }, 144)
        .controller
    ).toBe(true);
  });
});
