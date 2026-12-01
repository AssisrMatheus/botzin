// The indirect boost (T-517 Part J): the sky and sun boosts scale the indirect inputs only (the sky ambient level, the
// sun the probes gather, the flat-ground sun bounce); the sun light the materials take directly and the drawn sky's
// look values are unchanged; dropping either boost fails here.
// spec: docs/modern-rendering/global-illumination.md#indirect-boost-t-517-part-j
import { describe, expect, test } from 'bun:test';

import {
  activeLook,
  MAP_LOOKS,
  mapLookOf,
  selectMapLook
} from '../modern-look.ts';
import {
  flatSunBounceInto,
  probeSunRadianceInto,
  skyIndirectBoost,
  skyIndirectLevel,
  sunIndirectBoost
} from './indirect-boost.ts';
import { DEFAULT_GI_TUNING, GI_EFFECT, giLevers } from './probe-gi-params.ts';

/** A vector stand-in that records what it was set to. */
const vec = () => {
  const v = {
    b: Number.NaN,
    g: Number.NaN,
    r: Number.NaN,
    /** Records the three channels. */
    set: (r: number, g: number, b: number) => {
      v.r = r;
      v.g = g;
      v.b = b;

      return v;
    }
  };

  return v;
};

/** A sun light stand-in (colour and intensity, as `DirectionalLight` carries them). */
const sunLight = () => ({
  color: { b: 0.6, g: 0.7, r: 0.8 },
  intensity: Math.PI
});

const none = { giSkyBoost: 1, giSunBoost: 1 } as const;

describe('indirect boost (T-517 Part J)', () => {
  test('the levers default to 1 and rebake the probes', () => {
    expect(DEFAULT_GI_TUNING.skyBoost).toBe(1);
    expect(DEFAULT_GI_TUNING.sunBoost).toBe(1);
    expect(giLevers.defaults.skyBoost).toBe(1);
    expect(giLevers.defaults.sunBoost).toBe(1);
    expect(GI_EFFECT.skyBoost).toBe('rebake');
    expect(GI_EFFECT.sunBoost).toBe('rebake');
  });

  test('each boost is its lever times the map value, and only its own', () => {
    const tuning = { ...DEFAULT_GI_TUNING, skyBoost: 2, sunBoost: 5 };
    const look = { giSkyBoost: 1.5, giSunBoost: 3 };

    expect(skyIndirectBoost(tuning, look)).toBe(3);
    expect(sunIndirectBoost(tuning, look)).toBe(15);
  });

  test('the sky boost scales the sky ambient level; the sun boost does not', () => {
    const base = skyIndirectLevel(1.2, 0.3, DEFAULT_GI_TUNING, none);

    expect(base).toBeCloseTo(0.36, 12);
    expect(
      skyIndirectLevel(1.2, 0.3, DEFAULT_GI_TUNING, {
        giSkyBoost: 3,
        giSunBoost: 1
      })
    ).toBeCloseTo(base * 3, 12);
    expect(
      skyIndirectLevel(1.2, 0.3, DEFAULT_GI_TUNING, {
        giSkyBoost: 1,
        giSunBoost: 7
      })
    ).toBeCloseTo(base, 12);
  });

  test('the sun boost scales the sun the probes gather and leaves the direct sun light untouched', () => {
    const sun = sunLight();
    const at1 = probeSunRadianceInto(vec(), sun, 1, DEFAULT_GI_TUNING, none);
    const at3 = probeSunRadianceInto(vec(), sun, 1, DEFAULT_GI_TUNING, {
      giSkyBoost: 1,
      giSunBoost: 3
    });
    const skyOnly = probeSunRadianceInto(vec(), sun, 1, DEFAULT_GI_TUNING, {
      giSkyBoost: 4,
      giSunBoost: 1
    });

    expect(at1.r).toBeCloseTo(0.8 * Math.PI, 12);
    expect(at3.r).toBeCloseTo(at1.r * 3, 12);
    expect(at3.g).toBeCloseTo(at1.g * 3, 12);
    expect(at3.b).toBeCloseTo(at1.b * 3, 12);
    expect(skyOnly.r).toBeCloseTo(at1.r, 12);
    // The direct term reads the light itself: the boost never writes it.
    expect(sun).toEqual(sunLight());
  });

  test('the flat-ground sun bounce is the open-ground first bounce, scaled by the sun boost, zero below the horizon', () => {
    const sun = sunLight();
    const bounce = flatSunBounceInto(
      vec(),
      sun,
      0.5,
      0.3,
      DEFAULT_GI_TUNING,
      none
    );

    expect(bounce.r).toBeCloseTo(0.8 * Math.PI * 0.5 * 0.3, 12);
    expect(
      flatSunBounceInto(vec(), sun, 0.5, 0.3, DEFAULT_GI_TUNING, {
        giSkyBoost: 1,
        giSunBoost: 2
      }).g
    ).toBeCloseTo(bounce.g * 2, 12);
    expect(
      flatSunBounceInto(vec(), sun, -0.2, 0.3, DEFAULT_GI_TUNING, none).r
    ).toBe(0);
    expect(sun).toEqual(sunLight());
  });

  // Mutation guard: a map row's boost must reach the resolved look, so dropping it from `resolve` (or the row) fails.
  test('the boosted rows reach the resolved look and change no direct-light or drawn-sky value', () => {
    for (const map of ['world_4', 'iceland', 'swamp']) {
      const row = MAP_LOOKS[map];

      expect(row?.giSkyBoost ?? 1).toBeGreaterThan(1);
      selectMapLook(map);
      expect(activeLook.giSkyBoost).toBe(row?.giSkyBoost ?? 1);
      expect(activeLook.giSunBoost).toBe(row?.giSunBoost ?? 1);

      const resolved = mapLookOf(map);

      // The sun light, exposure and the drawn sky come from these fields; the boost is none of them.
      expect(activeLook.sunGain).toBe(resolved.sunGain);
      expect(activeLook.sunSaturation).toBe(resolved.sunSaturation);
      expect(activeLook.exposureBias).toBe(resolved.exposureBias);
      expect(activeLook.zenithShade).toBe(resolved.zenithShade);
      expect(activeLook.cloudLight).toBe(resolved.cloudLight);
      expect(activeLook.ambient).toBe(resolved.ambient);
    }

    selectMapLook('world_1');
    expect(activeLook.giSkyBoost).toBe(1);
    expect(activeLook.giSunBoost).toBe(1);
  });
});
