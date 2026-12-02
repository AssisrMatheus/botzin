import { expect, test } from 'bun:test';

import { sunDirectionFromAngles } from '../world/world-environment.ts';
import { GRADE_LIMITS } from './features/tone-params.ts';
import {
  activeLook,
  DEFAULT_MAP_LOOK,
  MAP_LOOKS,
  mapLookOf,
  modernLookLevers,
  modernLookParams,
  modernSunInto,
  saturatedInto,
  selectMapLook,
  syncActiveLook
} from './modern-look.ts';

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('at gain 1 and saturation 1 a colour is itself exactly', () => {
  const out: [number, number, number] = [0, 0, 0];

  expect(saturatedInto(out, [0.7, 0.7, 0.6], 1, 1)).toEqual([0.7, 0.7, 0.6]);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test("saturation keeps the colour's luminance and hue and pushes the channels apart; gain scales the result", () => {
  const out: [number, number, number] = [0, 0, 0];
  const grey = 0.2126 * 0.7 + 0.7152 * 0.7 + 0.0722 * 0.6;

  saturatedInto(out, [0.7, 0.7, 0.6], 2, 2);

  expect(out[0]).toBeCloseTo((grey + (0.7 - grey) * 2) * 2, 12);
  expect(out[2]).toBeCloseTo((grey + (0.6 - grey) * 2) * 2, 12);
  expect(out[2] / out[0]).toBeLessThan(0.6 / 0.7);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('a channel pushed below zero is held at zero', () => {
  const out: [number, number, number] = [0, 0, 0];

  saturatedInto(out, [1, 0.1, 0.1], 4, 1);

  expect(out[1]).toBe(0);
  expect(out[2]).toBe(0);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test("a map without a row takes the default; a row's fog and grade merge field by field", () => {
  expect(mapLookOf('unlisted_map')).toEqual(DEFAULT_MAP_LOOK);
  expect(mapLookOf('swamp').fog.valleyDensity).toBe(
    MAP_LOOKS.swamp?.fog?.valleyDensity ?? Number.NaN
  );
  expect(mapLookOf('iceland').fog.valleyDensity).toBe(
    DEFAULT_MAP_LOOK.fog.valleyDensity
  );
  // spec: docs/modern-rendering/fog.md#ground-fog
  expect(mapLookOf('swamp').groundFog).not.toBeNull();
  expect(mapLookOf('world_1').groundFog).toBeNull();
  expect(mapLookOf('iceland').groundFog).toBeNull();

  // Every shipped map has an authored row whose procedural grade sits inside ADR 0051 Amendment 2's guardrails.
  for (const map of [
    'world_1',
    'world_2',
    'world_3',
    'world_4',
    'world_5',
    'swamp',
    'metalworld_2',
    'iceland',
    'Islands',
    'deadcolony'
  ]) {
    expect(MAP_LOOKS[map]).toBeDefined();

    const { grade } = mapLookOf(map);

    expect(Math.abs(grade.contrast)).toBeLessThanOrEqual(
      GRADE_LIMITS.contrastMax
    );
    for (const channel of grade.whiteBalance) {
      expect(Math.abs(channel - 1)).toBeLessThanOrEqual(
        GRADE_LIMITS.whiteBalanceOffsetMax + 1e-12
      );
    }
    for (const channel of [...grade.shadowTint, ...grade.highlightTint]) {
      expect(Math.abs(channel)).toBeLessThanOrEqual(
        GRADE_LIMITS.tintMax + 1e-12
      );
    }
  }
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('the levers scale the selected row and every change bumps the version', () => {
  selectMapLook('iceland');
  const row = mapLookOf('iceland');

  expect(activeLook.ambient).toBe(row.ambient);
  expect(activeLook.exposureBias).toBe(row.exposureBias);

  const version = activeLook.version;

  expect(syncActiveLook()).toBe(false);
  modernLookParams.ambient = 2;
  expect(syncActiveLook()).toBe(true);
  expect(activeLook.ambient).toBeCloseTo(row.ambient * 2, 12);
  expect(activeLook.version).toBeGreaterThan(version);

  Object.assign(modernLookParams, modernLookLevers.defaults);
  selectMapLook('world_1');
  expect(activeLook.sunGain).toBe(DEFAULT_MAP_LOOK.sunGain);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('the levers are identities at their defaults', () => {
  const d = modernLookLevers.defaults;

  expect(d.exposureBias).toBe(0);
  expect([
    d.ambient,
    d.cloudLight,
    d.fogSaturation,
    d.groundBounce,
    d.sunGain,
    d.sunSaturation,
    d.valleyDensity,
    d.zenithShade
  ]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
});

// spec: docs/modern-rendering/reference-frame.md#look-calibration
test('the Modern sun: none in the look keeps the mission sun; a look sun lights from its angles; a lever offset moves it as it moves the mission sun (ADR 0057)', () => {
  const out: [number, number, number] = [0, 0, 0];
  const mission = sunDirectionFromAngles(240, 25);

  expect(
    modernSunInto(out, mission, mission, {
      sunAzimuth: Number.NaN,
      sunElevation: Number.NaN
    })
  ).toEqual([...mission]);

  const raised = modernSunInto([0, 0, 0], mission, mission, {
    sunAzimuth: 120,
    sunElevation: 40
  });
  const expected = sunDirectionFromAngles(120, 40);

  for (let i = 0; i < 3; i += 1)
    expect(raised[i]).toBeCloseTo(expected[i] ?? 0, 9);

  // The `sky` levers turned the mission sun by +30 azimuth and -10 elevation: the Modern sun turns the same.
  const moved = modernSunInto(
    [0, 0, 0],
    mission,
    sunDirectionFromAngles(270, 15),
    {
      sunAzimuth: 120,
      sunElevation: 40
    }
  );
  const movedExpected = sunDirectionFromAngles(150, 30);

  for (let i = 0; i < 3; i += 1)
    expect(moved[i]).toBeCloseTo(movedExpected[i] ?? 0, 9);
});

// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
// spec: docs/modern-rendering/water.md#liquids-as-built-t-461
test('selecting the sheltered map clears the exposed ocean foam', () => {
  selectMapLook('Islands');
  expect(activeLook.liquids.openWaterFoam).toBe(1.2);
  selectMapLook('swamp');
  expect(activeLook.liquids.openWaterFoam).toBe(0);
  selectMapLook('world_1');
  expect(activeLook.liquids.openWaterFoam).toBe(0);
});

test('selecting a map updates its shore wave height', () => {
  selectMapLook('Islands');
  expect(activeLook.liquids.shoreWaveHeight).toBe(1);
  selectMapLook('swamp');
  expect(activeLook.liquids.shoreWaveHeight).toBe(0.06);
  selectMapLook('world_1');
  expect(activeLook.liquids.shoreWaveHeight).toBe(0.5);
});
