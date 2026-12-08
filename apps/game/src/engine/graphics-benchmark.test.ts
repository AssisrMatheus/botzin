// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
import { resolveSettings } from '@botzin/graphics-presets/resolve-settings';
import {
  CLASSIC_ONLY_FREE_SETTINGS,
  FULL_DEVICE
} from '@botzin/graphics-presets/rules';
import { type SettingValue } from '@botzin/graphics-presets/settings';
import { expect, test } from 'bun:test';

import { calibrateGraphics } from './graphics-benchmark.ts';
import { playerGraphicsSections } from './player-graphics.ts';

test('a slower second map limits one setting while cheap quality survives on both', async () => {
  const calls: {
    map: string;
    settings: Readonly<Record<string, SettingValue>>;
  }[] = [];
  const result = await calibrateGraphics(
    (map, settings) => {
      calls.push({ map, settings });
      const resolved = resolveSettings(settings);
      expect(resolved instanceof Error ? resolved : resolved.report).toEqual(
        []
      );
      return Promise.resolve([
        map === 'swamp' && settings.shadowQuality === 'ultra' ? 25 : 12
      ]);
    },
    { cameraShake: 0.5 }
  );
  for (const id of Object.keys(result.settings).filter(
    (id) => id !== 'targetFps'
  )) {
    expect(
      new Set(calls.map((call) => call.settings[id])).size
    ).toBeGreaterThan(1);
  }
  expect(result.settings.shadowQuality).toBe('high');
  expect(result.settings.textureFiltering).toBe('ultra');
  expect(result.settings.textureQuality).toBe('ultra');
  expect(Object.keys(result.settings).sort()).toEqual(
    [
      ...playerGraphicsSections.display,
      ...playerGraphicsSections.environment,
      ...playerGraphicsSections.effects
    ].sort()
  );
  expect(
    calls
      .filter(({ map }, i) => map !== calls[i - 1]?.map)
      .map(({ map }) => map)
  ).toEqual(['world_1', 'swamp', 'world_1']);
  expect(calls.slice(-2)).toEqual([
    { map: 'swamp', settings: result.settings },
    { map: 'world_1', settings: result.settings }
  ]);
  expect(result.maps.map(({ fps, map }) => [map, fps])).toEqual([
    ['world_1', 1000 / 12],
    ['swamp', 1000 / 12]
  ]);
});

test('a display capped at 60 keeps free detail and reserves the slower map’s budget', async () => {
  const result = await calibrateGraphics(
    (map, settings) =>
      Promise.resolve([
        map === 'world_1' && settings.targetResolution === 1 ? 25 : 1000 / 60
      ]),
    { limitFps: false, motionBlur: 0.4 }
  );
  expect(result.settings.targetResolution).toBe(0.87);
  expect(result.settings.antiAliasing).toBe('high');
  expect(result.settings.geometryDetail).toBe(2);
  expect(result.settings.motionBlur).toBe(0.4);
  expect(result.settings.targetFps).toBe(70);
  expect(result.settings.limitFps).toBe(false);
});

test('FPS is frames per elapsed second and lows use nearest-rank frame times', async () => {
  const frames = [
    60,
    ...Array<number>(988).fill(10),
    ...Array<number>(10).fill(20),
    40
  ];
  const result = await calibrateGraphics(() => Promise.resolve(frames), {});
  for (const map of result.maps) {
    expect(map.frames).toEqual(frames);
    expect(map.fps).toBeCloseTo(1_000_000 / 10180);
    expect(map.low1).toBe(50);
    expect(map.low01).toBe(25);
  }
});

test('missing or invalid timing cannot select a profile', async () => {
  for (const frames of [[], [0], [Number.NaN], [-1], [Infinity]])
    expect(
      await calibrateGraphics(() => Promise.resolve(frames), {}).catch(
        (error: unknown) => error
      )
    ).toBeInstanceOf(RangeError);
});

test('dynamic resolution cannot conceal an over-budget effect on either map', async () => {
  const result = await calibrateGraphics(
    (_map, settings) => {
      if (settings.textureFiltering === 'ultra') return Promise.resolve(null);
      const cost = settings.shadowQuality === 'ultra' ? 30 : 8;
      return Promise.resolve([
        settings.dynamicResolution ? Math.min(cost, 1000 / 70) : cost
      ]);
    },
    { dynamicResolution: true }
  );
  expect(result.settings.shadowQuality).toBe('high');
  expect(result.settings.textureFiltering).toBe('high');
});

// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
test('on a Classic-only device every trial is one the device accepts, and only the free settings vary', async () => {
  const calls: Readonly<Record<string, SettingValue>>[] = [];
  const result = await calibrateGraphics(
    (_map, settings) => {
      calls.push(settings);
      const resolved = resolveSettings(settings, {
        device: { ...FULL_DEVICE, classicOnly: true }
      });
      expect(resolved instanceof Error ? resolved : resolved.report).toEqual(
        []
      );
      return Promise.resolve([12]);
    },
    { shadowQuality: 'ultra' },
    CLASSIC_ONLY_FREE_SETTINGS
  );
  const varied = Object.keys(result.settings).filter(
    (id) => new Set(calls.map((call) => call[id])).size > 1
  );
  expect(varied.every((id) => CLASSIC_ONLY_FREE_SETTINGS.has(id))).toBe(true);
  expect(result.settings.shadowQuality).toBe('classic');
  expect(result.maps.map((map) => map.map)).toEqual(['world_1', 'swamp']);
});
