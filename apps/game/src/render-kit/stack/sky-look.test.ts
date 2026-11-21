// spec: docs/specs/game/scenes/validation.md#render-levers
import { describe, expect, test } from 'bun:test';

import { sunDirectionFromAngles } from '../world/world-environment.ts';
import {
  applySkyLook,
  bindSkyLookLevers,
  fogLookLevers,
  fogLookParams,
  fogOf,
  fogTuningOf,
  hexToRgb,
  lightingOf,
  type MissionFog,
  type MissionSun,
  skyLookLevers,
  skyLookParams,
  weatherLookLevers,
  weatherLookParams,
  windInto
} from './sky-look.ts';
import { IDENTITY_TUNING } from './world-fog-layers.ts';

/** world_1's `Sun` (`world_1.mis:49-54`). */
const SUN: MissionSun = {
  ambient: [0.4, 0.4, 0.45],
  azimuth: 240,
  color: [0.9, 0.85, 0.8],
  elevation: 25
};
const FOG: MissionFog = {
  color: [0.5, 0.6, 0.7],
  distance: 300,
  visibleDistance: 500
};

describe('the render-side sky levers', () => {
  test('the defaults draw the mission exactly', () => {
    const lighting = lightingOf(SUN, skyLookLevers.defaults);

    expect(lighting.color).toEqual(SUN.color);
    expect(lighting.ambient).toEqual(SUN.ambient);
    expect(lighting.direction).toEqual(
      sunDirectionFromAngles(SUN.azimuth, SUN.elevation)
    );
    expect(fogOf(FOG, fogLookLevers.defaults)).toEqual(FOG);
  });

  // spec: docs/modern-rendering/time-of-day-weather.md#13-sun-colour-per-altitude-anchored-to-the-missions-sun
  test('a lowered sun reddens and dims through the atmosphere; the mission elevation keeps its colour (T-460)', () => {
    const dusk = lightingOf(SUN, {
      ...skyLookLevers.defaults,
      elevationOffset: 3 - SUN.elevation
    });
    const same = lightingOf(SUN, {
      ...skyLookLevers.defaults,
      azimuthOffset: 40
    });

    expect(same.color).toEqual(SUN.color);
    expect(dusk.color[0] / dusk.color[2]).toBeGreaterThan(
      (SUN.color[0] / SUN.color[2]) * 2
    );
    expect(dusk.color[1]).toBeLessThan(SUN.color[1]);
  });

  test('offsets, multipliers and scales move the sun and the fog', () => {
    const lighting = lightingOf(SUN, {
      ...skyLookLevers.defaults,
      atmosphereSun: false,
      azimuthOffset: 90,
      elevationOffset: 200,
      sunColour: '#ff0000',
      sunIntensity: 2
    });

    expect(lighting.color).toEqual([1.8, 0, 0]);
    // The elevation is clamped to 90: the light travels straight down.
    const direction = sunDirectionFromAngles(330, 90);

    expect(lighting.direction[2]).toBeCloseTo(direction[2], 12);
    expect(lighting.direction[2]).toBeCloseTo(-1, 12);

    const fog = fogOf(FOG, {
      colour: '#808080',
      distanceScale: 4,
      visibleScale: 2
    });

    expect(fog.visibleDistance).toBe(1000);
    // The haze never starts beyond the distance where it is whole.
    expect(fog.distance).toBe(1000);
    expect(fog.color[0]).toBeCloseTo(0.5 * (128 / 255), 12);
  });

  test('hexToRgb reads #rrggbb and treats anything else as white', () => {
    expect(hexToRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(hexToRgb('red')).toEqual([1, 1, 1]);
  });

  test('the wind override writes a unit direction and its speed, off leaves the snapshot', () => {
    const direction: [number, number, number] = [9, 9, 9];

    expect(windInto(weatherLookLevers.defaults, direction)).toBeUndefined();
    expect(direction).toEqual([9, 9, 9]);

    const speed = windInto(
      { windAzimuth: 90, windOverride: true, windSpeed: 12 },
      direction
    );

    expect(speed).toBe(12);
    expect(direction[0]).toBeCloseTo(1, 12);
    expect(direction[1]).toBeCloseTo(0, 12);
    expect(direction[2]).toBe(0);
  });

  test('binding resets the values, a write applies the look once, unbinding restores the mission', () => {
    const applied: unknown[] = [];
    const fogs: unknown[] = [];
    type Binding = {
      read: () => unknown;
      write: (value: unknown) => void;
    };
    const bound = new Map<string, Record<string, Binding>>();
    const binder = {
      /** Records the group's bindings; the unbinder forgets them. */
      bind: (group: { name: string }, bindings: unknown) => {
        bound.set(group.name, bindings as Record<string, Binding>);

        return () => bound.delete(group.name);
      }
    };

    skyLookParams.sunIntensity = 3;
    weatherLookParams.windOverride = true;

    const unbind = bindSkyLookLevers(binder as never, {
      fog: {
        /** Records the fog. */
        setFog: (fog) => fogs.push(fog)
      },
      lighting: {
        /** Records the light. */
        setSunLight: (light) => applied.push(light)
      },
      missionFog: FOG,
      missionSun: SUN
    });

    expect(skyLookParams.sunIntensity).toBe(1);
    expect(weatherLookParams.windOverride).toBe(false);
    expect([...bound.keys()]).toEqual(['sky', 'fog', 'weather']);
    expect(applied).toHaveLength(0);

    bound.get('sky')?.sunIntensity?.write(2);
    expect(applied).toHaveLength(1);
    expect((applied[0] as { color: number[] }).color[0]).toBeCloseTo(1.8, 12);

    bound.get('weather')?.windSpeed?.write(5);
    expect(applied).toHaveLength(1);
    expect(fogLookParams.distanceScale).toBe(1);

    unbind();
    expect(bound.size).toBe(0);
    expect(skyLookParams.sunIntensity).toBe(1);
    expect(applied.at(-1)).toEqual(lightingOf(SUN, skyLookLevers.defaults));
    expect(fogs.at(-1)).toEqual(FOG);
  });

  test('applySkyLook moves both targets', () => {
    const calls: string[] = [];

    applySkyLook({
      fog: {
        /** Records the call. */
        setFog: () => calls.push('fog')
      },
      lighting: {
        /** Records the call. */
        setSunLight: () => calls.push('sun')
      },
      missionFog: FOG,
      missionSun: SUN
    });
    expect(calls).toEqual(['sun', 'fog']);
  });
});

test('the fog levers tune the Modern layers, the identity at their defaults (T-455)', () => {
  expect(fogTuningOf(fogLookLevers.defaults)).toEqual(IDENTITY_TUNING);
});
