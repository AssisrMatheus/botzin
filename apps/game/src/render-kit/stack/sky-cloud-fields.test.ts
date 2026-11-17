// T-231: `readSky` reads the cloud layers' fields and the wind (`Sky::initSkyData` `bin:0x6108a0` is what uses them). The values
// are deadcolony's, copied from `deadcolony.mis:24-31,41`; a field a mission omits takes the engine's constructor default
// (stock `sky.cc:58,79-80`: wind (1, 0, 0), height 0, speed `0.0001 * (1 + i)`).
import { describe, expect, test } from 'bun:test';

import {
  type MissionObjectData,
  readSky
} from '../../renderer/map-environment.ts';

const base = {
  fogColor: '0.43 0.43 0.35 1',
  fogDistance: '55',
  fogVolume1: '700 0 700',
  materialList: '~/data/skies/deadcolony/sky_wz.dml',
  noRenderBans: '0',
  renderBottomTexture: '0',
  useSkyTextures: '1',
  visibleDistance: '800'
};

/** A `Sky` mission object with the given extra fields. */
const skyOf = (fields: Record<string, string>): MissionObjectData => ({
  children: [],
  class: 'Sky',
  fields: { ...base, ...fields },
  name: 'Sky'
});

describe('Sky cloud fields', () => {
  test('deadcolony: three layers, their speeds and the wind', () => {
    const sky = readSky(
      skyOf({
        'cloudHeightPer["0"]': '0.5',
        'cloudHeightPer["1"]': '0.2',
        'cloudHeightPer["2"]': '0.1',
        cloudSpeed1: '0.011',
        cloudSpeed2: '0.015',
        cloudSpeed3: '0.004',
        windVelocity: '-3.28942 -5.01794 0'
      })
    );

    expect(sky).not.toBeInstanceOf(Error);
    if (sky instanceof Error) return;
    expect(sky.cloudHeightPer).toEqual([0.5, 0.2, 0.1]);
    expect(sky.cloudSpeed).toEqual([0.011, 0.015, 0.004]);
    expect(sky.wind).toEqual([-3.28942, -5.01794]);
  });

  test('absent fields take the constructor defaults', () => {
    const sky = readSky(skyOf({}));

    expect(sky).not.toBeInstanceOf(Error);
    if (sky instanceof Error) return;
    expect(sky.cloudHeightPer).toEqual([0, 0, 0]);
    expect(sky.cloudSpeed[0]).toBeCloseTo(0.0001, 12);
    expect(sky.cloudSpeed[1]).toBeCloseTo(0.0002, 12);
    expect(sky.cloudSpeed[2]).toBeCloseTo(0.0003, 12);
    expect(sky.wind).toEqual([1, 0]);
  });
});
