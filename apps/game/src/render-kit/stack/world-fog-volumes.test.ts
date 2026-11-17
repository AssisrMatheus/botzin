// Parity tests of the fog volumes' haze (T-204). The expected numbers are worked by hand from the binary's code:
// `SceneState::setupFog` `bin:0x5e00f0` (band construction), `SceneState::getHazeAndFog` `bin:0x5df920` and the band
// loop of `bin:0x5df840`, with the missions' `Sky` values (`work/scripts/embedded/base/data/missions/<map>.mis`).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  type MissionObjectData,
  readSky
} from '../../renderer/map-environment.ts';
import { skyBans, skyBox } from './sky-state.ts';
import {
  buildFogBands,
  buildFogBandsInto,
  countFogVolumes,
  createPackedFogBands,
  hazeAndFog,
  hazeAndFogPacked,
  MAX_FOG_BANDS,
  packBands,
  volumeHaze,
  volumeHazeFixed
} from './world-fog-volumes.ts';
import { fogFactorOf } from './world-fog.ts';

/** The fog fields of each mission's `Sky` object, copied from the `.mis` files (the colours are not read). */
const SKIES: Readonly<
  Record<
    string,
    {
      readonly fogDistance: string;
      readonly storm: readonly [string, string, string];
      readonly visibleDistance: string;
      readonly volumes: readonly [string, string, string];
    }
  >
> = {
  deadcolony: {
    fogDistance: '55',
    storm: ['0', '0', '0'],
    visibleDistance: '800',
    volumes: ['700 0 700', '0 0 0', '0 0 0']
  },
  iceland: {
    fogDistance: '300',
    storm: ['1', '0', '0'],
    visibleDistance: '500',
    volumes: ['300 0 71', '0 0 0', '0 0 0']
  },
  Islands: {
    fogDistance: '100',
    storm: ['0', '0', '0'],
    visibleDistance: '1000',
    volumes: ['100 0 75', '300 150 150', '300 150 150']
  },
  metalworld_2: {
    fogDistance: '1000',
    storm: ['0', '0', '0'],
    visibleDistance: '1200',
    volumes: ['100 0 20', '200 20 40', '100 40 60']
  },
  swamp: {
    fogDistance: '200',
    storm: ['0', '0', '0'],
    visibleDistance: '500',
    volumes: ['15 10 41', '0 0 0', '0 0 0']
  },
  world_1: {
    fogDistance: '300',
    storm: ['1', '0', '0'],
    visibleDistance: '500',
    volumes: ['300 0 71', '0 0 0', '0 0 0']
  },
  world_2: {
    fogDistance: '5000',
    storm: ['0', '0', '0'],
    visibleDistance: '1500',
    volumes: ['0 0 0', '0 0 0', '0 0 0']
  },
  world_3: {
    fogDistance: '100',
    storm: ['0', '0', '0'],
    visibleDistance: '1000',
    volumes: ['100 0 75', '300 150 150', '300 150 150']
  },
  world_4: {
    fogDistance: '300',
    storm: ['0', '0', '0'],
    visibleDistance: '500',
    volumes: ['20 190 197', '0 0 0', '0 0 0']
  },
  world_5: {
    fogDistance: '400',
    storm: ['0', '0', '0'],
    visibleDistance: '500',
    volumes: ['300 0 5', '0 0 0', '0 0 0']
  }
};

/** A `Sky` mission object with the fog fields of {@link SKIES} (the colour, sky and cloud fields are the world_1 ones). */
const skyObject = (name: string): MissionObjectData => {
  const sky = SKIES[name];

  if (sky === undefined) {
    throw new Error(`no sky ${name}`);
  }

  return {
    children: [],
    class: 'Sky',
    fields: {
      fogColor: '0.5 0.5 0.5 1.0',
      fogDistance: sky.fogDistance,
      fogStorm1: sky.storm[0],
      fogStorm2: sky.storm[1],
      fogStorm3: sky.storm[2],
      fogVolume1: sky.volumes[0],
      fogVolume2: sky.volumes[1],
      fogVolume3: sky.volumes[2],
      fogVolumeColor1:
        '128.000000 128.000000 128.000000 -222768174765569860000000000000000000000.000000',
      materialList: '~/data/skies/sky_day.dml',
      noRenderBans: '0',
      renderBottomTexture: '0',
      useSkyTextures: '1',
      visibleDistance: sky.visibleDistance
    },
    name: 'Sky'
  };
};

/** The sky of a map, which must read. */
const skyOf = (name: string) => {
  const sky = readSky(skyObject(name));

  if (sky instanceof Error) {
    throw sky;
  }

  return sky;
};

/** The haze (ramp plus volumes) of a map's sky for a camera at `camZ`, a point `distance` away and `deltaZ` above it. */
const hazeOf = (
  name: string,
  camZ: number,
  distance: number,
  deltaZ: number
) => {
  const sky = skyOf(name);

  return hazeAndFog(
    fogFactorOf(sky),
    buildFogBands(sky.fogVolumes, camZ),
    distance,
    deltaZ
  );
};

describe('readSky reads every volume as Sky::onAdd counts them', () => {
  test('the volume counts of the missions (bin:0x60be60: stop at a visible distance of -1 or 0)', () => {
    const counts = Object.fromEntries(
      Object.keys(SKIES).map((name) => [name, skyOf(name).fogVolumes.length])
    );

    expect(counts).toEqual({
      deadcolony: 1,
      iceland: 1,
      Islands: 3,
      metalworld_2: 3,
      swamp: 1,
      world_1: 1,
      world_2: 0,
      world_3: 3,
      world_4: 1,
      world_5: 1
    });
  });

  test('a storm volume starts at percentage 0 and the others at 1 (sky.cc:132)', () => {
    expect(skyOf('world_1').fogVolumes.map((v) => v.percentage)).toEqual([0]);
    expect(skyOf('iceland').fogVolumes.map((v) => v.percentage)).toEqual([0]);
    expect(skyOf('swamp').fogVolumes.map((v) => v.percentage)).toEqual([1]);
    expect(skyOf('metalworld_2').fogVolumes.map((v) => v.percentage)).toEqual([
      1, 1, 1
    ]);
  });

  test('the values the missions carry', () => {
    expect(skyOf('swamp').fogVolumes).toEqual([
      { maxHeight: 41, minHeight: 10, percentage: 1, visibleDistance: 15 }
    ]);
    expect(skyOf('deadcolony').fogVolumes).toEqual([
      { maxHeight: 700, minHeight: 0, percentage: 1, visibleDistance: 700 }
    ]);
    expect(skyOf('metalworld_2').fogVolumes).toEqual([
      { maxHeight: 20, minHeight: 0, percentage: 1, visibleDistance: 100 },
      { maxHeight: 40, minHeight: 20, percentage: 1, visibleDistance: 200 },
      { maxHeight: 60, minHeight: 40, percentage: 1, visibleDistance: 100 }
    ]);
    expect(skyOf('Islands').fogVolumes.slice(1)).toEqual([
      { maxHeight: 150, minHeight: 150, percentage: 1, visibleDistance: 300 },
      { maxHeight: 150, minHeight: 150, percentage: 1, visibleDistance: 300 }
    ]);
  });

  test('countFogVolumes stops at -1 or 0 and at three', () => {
    expect(countFogVolumes([100, 0, 50])).toBe(1);
    expect(countFogVolumes([100, -1, 50])).toBe(1);
    expect(countFogVolumes([100, 200, 300, 400])).toBe(3);
    expect(countFogVolumes([])).toBe(0);
  });

  const dir = join(
    import.meta.dir,
    '../../../../../work/scripts/embedded/base/data/missions'
  );

  test.skipIf(!existsSync(join(dir, 'swamp.mis')))(
    'the cited .mis files carry the literals above',
    () => {
      for (const [name, sky] of Object.entries(SKIES)) {
        const text = readFileSync(join(dir, `${name}.mis`), 'utf8');
        /** One field of the mission's `Sky` block as written. */
        const field = (key: string) =>
          new RegExp(`\\b${key} = "([^"]*)";`, 'u').exec(text)?.[1];

        expect([1, 2, 3].map((n) => field(`fogVolume${String(n)}`))).toEqual([
          ...sky.volumes
        ]);
        expect([1, 2, 3].map((n) => field(`fogStorm${String(n)}`))).toEqual([
          ...sky.storm
        ]);
        expect(field('fogDistance')).toBe(sky.fogDistance);
        expect(field('visibleDistance')).toBe(sky.visibleDistance);
      }
    }
  );
});

describe('setupFog bands (bin:0x5e00f0)', () => {
  test('swamp from below the volume: a gap band to its floor, then fog', () => {
    const bands = buildFogBands(skyOf('swamp').fogVolumes, 0);

    expect(bands.positive).toEqual([
      { cap: 10, factor: 0, isFog: false },
      { cap: 31, factor: 1 / 15, isFog: true }
    ]);
    expect(bands.negative).toEqual([]);
  });

  test('swamp from inside the volume has a positive and a negative fog band', () => {
    const bands = buildFogBands(skyOf('swamp').fogVolumes, 30);

    expect(bands.positive).toEqual([{ cap: 11, factor: 1 / 15, isFog: true }]);
    expect(bands.negative).toEqual([{ cap: 20, factor: 1 / 15, isFog: true }]);
  });

  test('a camera above every volume has no positive bands', () => {
    const bands = buildFogBands(skyOf('swamp').fogVolumes, 100);

    expect(bands.positive).toEqual([]);
    expect(bands.negative).toEqual([
      { cap: 59, factor: 0, isFog: false },
      { cap: 31, factor: 1 / 15, isFog: true }
    ]);
  });

  test('metalworld_2 stacks three fog bands without gaps', () => {
    expect(
      buildFogBands(skyOf('metalworld_2').fogVolumes, 10).positive
    ).toEqual([
      { cap: 10, factor: 1 / 100, isFog: true },
      { cap: 20, factor: 1 / 200, isFog: true },
      { cap: 20, factor: 1 / 100, isFog: true }
    ]);
  });

  test('Islands: a zero-thickness volume adds a gap band and a band of cap 0', () => {
    expect(buildFogBands(skyOf('Islands').fogVolumes, 10).positive).toEqual([
      { cap: 65, factor: 1 / 100, isFog: true },
      { cap: 75, factor: 0, isFog: false },
      { cap: 0, factor: 1 / 300, isFog: true },
      { cap: 0, factor: 1 / 300, isFog: true }
    ]);
  });

  test('a storm volume at percentage 0 has factor 0', () => {
    expect(buildFogBands(skyOf('world_1').fogVolumes, 10).positive).toEqual([
      { cap: 61, factor: 0, isFog: true }
    ]);
  });
});

describe('getHazeAndFog (bin:0x5df920)', () => {
  test('swamp: volume fog at (camera 0, 9 away, 20 up) is 4.5 / 15', () => {
    // The ray covers the 10-high gap in half of its distance (9 * 10 / 20 = 4.5 left), then 4.5 / 15 inside the volume;
    // the ramp (fog distance 200) is 0.
    expect(hazeOf('swamp', 0, 9, 20)).toBeCloseTo(4.5 / 15, 6);
  });

  test('swamp: inside the volume a point 15 away looking down is fully fogged, 6 away is 0.4', () => {
    expect(hazeOf('swamp', 30, 6, -10)).toBeCloseTo(0.4, 6);
    expect(hazeOf('swamp', 30, 15, -10)).toBe(1);
  });

  test('swamp: a point that stays below the volume floor sees no volume at all', () => {
    // Camera 0, point 5 away and 5 up: the 10-high gap band swallows the whole ray.
    expect(hazeOf('swamp', 0, 5, 5)).toBe(0);
  });

  test('deadcolony: camera 50, 300 away and 100 up: ramp plus 300 / 700', () => {
    const ramp = fogFactorOf(skyOf('deadcolony'));
    const remaining = 1 - Math.min(1, (300 - 55) / (800 - 55));

    expect(ramp(300)).toBeCloseTo(1 - remaining * remaining, 9);
    // The volume's top is 700, far above the 100-high ray, so the single fog band covers all of it.
    expect(hazeOf('deadcolony', 50, 300, 100)).toBeCloseTo(
      1 - remaining * remaining + 300 / 700,
      6
    );
    // A short ray stays under the ramp's start (55) and is only the volume term.
    expect(hazeOf('deadcolony', 50, 35, 10)).toBeCloseTo(35 / 700, 6);
  });

  test('metalworld_2: three stacked volumes, a ray from camera 10 to 30 above (100 away)', () => {
    // Band 1 (cap 10, 1/100): 100 * 10 / 30 = 33.33 -> 0.3333; band 2 (cap 20, 1/200): the remaining 20 high take
    // 66.67 -> 0.3333; the ray is spent. The ramp (fog distance 1000) is 0.
    expect(hazeOf('metalworld_2', 10, 100, 30)).toBeCloseTo(2 / 3, 6);
  });

  test('Islands: the zero-thickness volumes add exactly nothing', () => {
    const full = skyOf('Islands');
    const only = [full.fogVolumes[0]].filter((volume) => volume !== undefined);
    const ramp = fogFactorOf(full);

    for (const [distance, deltaZ] of [
      [100, 100],
      [100, 200],
      [400, 300],
      [50, 20],
      [900, -40]
    ] as const) {
      expect(
        hazeAndFog(ramp, buildFogBands(full.fogVolumes, 10), distance, deltaZ)
      ).toBe(hazeAndFog(ramp, buildFogBands(only, 10), distance, deltaZ));
    }

    // 100 away, 100 up: the 65-high fog band takes 65 of the distance (0.65); the 75-high gap band stops the ray.
    expect(hazeOf('Islands', 10, 100, 100)).toBeCloseTo(0.65, 6);
    // 100 away, 200 up: 32.5 in the fog band, then the gap swallows the rest, then the two empty bands add 0.
    expect(hazeOf('Islands', 10, 100, 200)).toBeCloseTo(0.325, 6);
  });

  test('world_1 and iceland: a storm volume at percentage 0 leaves the ramp alone', () => {
    for (const name of ['world_1', 'iceland']) {
      const sky = skyOf(name);
      const ramp = fogFactorOf(sky);

      for (const camZ of [0, 30, 80]) {
        for (const [distance, deltaZ] of [
          [100, 20],
          [350, -30],
          [450, 10]
        ] as const) {
          expect(
            hazeAndFog(
              ramp,
              buildFogBands(sky.fogVolumes, camZ),
              distance,
              deltaZ
            )
          ).toBe(ramp(distance));
        }
      }
    }
  });

  test('past the visible distance the haze is 1 and the sum is clamped to 1', () => {
    expect(hazeOf('swamp', 0, 600, 20)).toBe(1);
    expect(hazeOf('swamp', 30, 100, -10)).toBe(1);
  });

  test('the gap band consumes height without fog: a swamp ray that just clears the floor', () => {
    // Height 10 equals the gap cap: not `<`, so the gap takes all of 10 / 10 of the distance and the fog band
    // receives a ray of distance 0 and height 0.
    expect(
      volumeHaze(buildFogBands(skyOf('swamp').fogVolumes, 0), 40, 10)
    ).toBe(0);
  });
});

describe('the shader algebra (fixed band count, live mask) equals the loop', () => {
  test('every map, several cameras and rays', () => {
    for (const name of Object.keys(SKIES)) {
      const sky = skyOf(name);

      for (const camZ of [-20, 0, 8, 30, 70, 160, 250]) {
        const bands = buildFogBands(sky.fogVolumes, camZ);
        const packed = {
          negative: packBands(bands.negative),
          positive: packBands(bands.positive)
        };

        expect(packed.positive.length).toBe(MAX_FOG_BANDS * 2);

        for (const distance of [1, 9, 40, 100, 333, 800]) {
          for (const deltaZ of [-90, -30, -4, 3, 20, 55, 130, 400]) {
            expect(volumeHazeFixed(packed, distance, deltaZ)).toBeCloseTo(
              volumeHaze(bands, distance, deltaZ),
              4
            );
          }
        }
      }
    }
  });
});

describe('the sky bans with several volumes (calcAlphas_Heights, bin:0x60bed0)', () => {
  /** The sky params of a map. */
  const paramsOf = (name: string) => {
    const sky = skyOf(name);

    return {
      fogVolumes: sky.fogVolumes,
      visibleDistance: sky.visibleDistance * sky.visibleDistanceMod
    };
  };

  test('Islands at camera height 100, worked from the binary by hand', () => {
    // The fog line is the highest volume top, 150, so the camera is 50 deep. `setVis` is the last volume's distance,
    // 1000 + (300 - 1000) * 1 = 300. Volume 1 (distance 100 < 300) has `visValue = 75 - 100 < 0`: no term. Volume 2
    // (distance 300 is not < 300): none. So `visDis` stays 300.
    const { half, sphereHeight } = skyBox(1000);
    const depth = 50;
    const visDis = 300;
    const sideA = Math.sqrt(visDis * visDis - depth * depth);
    const lower = (half * depth) / sideA;
    const bans = skyBans(paramsOf('Islands'), 100);

    expect(bans.depthInFog).toBe(depth);
    expect(bans.lower).toBeCloseTo(lower, 9);
    expect(bans.alphaLower).toBeCloseTo(lower / sphereHeight, 9);
    expect(bans.alphaUpper).toBe(0);
    expect(bans.upper).toBeCloseTo(sphereHeight, 9);
  });

  test('metalworld_2 at camera height 10: the earlier volumes shorten the sight line', () => {
    // fog line 60, depth 50; `setVis` = 1200 + (100 - 1200) * 1 = 100. Volume 1 (distance 100): not < 100. Volume 2
    // (distance 200 + ... = 1200 + (200 - 1200) = 200): not < 100. `visDis` stays 100, which is > depth 50.
    const { half, sphereHeight } = skyBox(1200);
    const sideA = Math.sqrt(100 * 100 - 50 * 50);
    const lower = Math.min(sphereHeight, (half * 50) / sideA);
    const bans = skyBans(paramsOf('metalworld_2'), 10);

    expect(bans.depthInFog).toBe(50);
    expect(bans.lower).toBeCloseTo(lower, 9);
  });

  test('a camera above the fog line draws the plain bans (0 and 60)', () => {
    const bans = skyBans(paramsOf('Islands'), 240);

    expect(bans.lower).toBe(0);
    expect(bans.upper).toBe(60);
  });
});

describe('the allocation-free rebuild (T-244)', () => {
  test('buildFogBandsInto writes exactly the packed bands of buildFogBands, for every map and camera height', () => {
    const into = createPackedFogBands();

    for (const name of Object.keys(SKIES)) {
      const sky = skyOf(name);

      // Heights in and between every volume, and a sweep that revisits earlier ones (stale slots must be re-padded).
      for (const camZ of [
        250, -20, 0, 8, 20, 30, 45, 70, 75, 150, 160, 9, 250
      ]) {
        const bands = buildFogBands(sky.fogVolumes, camZ);

        buildFogBandsInto(sky.fogVolumes, camZ, into);

        expect(into.positive).toEqual(packBands(bands.positive));
        expect(into.negative).toEqual(packBands(bands.negative));
      }
    }
  });

  test('a fresh storage is all pads, so the haze is the ramp alone until bands are built', () => {
    const fresh = createPackedFogBands();
    const ramp = fogFactorOf(skyOf('swamp'));

    expect(fresh.positive).toEqual(packBands([]));
    expect(hazeAndFogPacked(ramp, fresh, 100, 20)).toBe(ramp(100));
  });

  test('hazeAndFogPacked equals hazeAndFog on the loop bands', () => {
    const into = createPackedFogBands();

    for (const name of Object.keys(SKIES)) {
      const sky = skyOf(name);
      const ramp = fogFactorOf(sky);

      for (const camZ of [-20, 8, 30, 70, 160]) {
        buildFogBandsInto(sky.fogVolumes, camZ, into);

        for (const distance of [1, 9, 40, 100, 333, 900]) {
          for (const deltaZ of [-90, -4, 3, 20, 130]) {
            expect(hazeAndFogPacked(ramp, into, distance, deltaZ)).toBeCloseTo(
              hazeAndFog(
                ramp,
                buildFogBands(sky.fogVolumes, camZ),
                distance,
                deltaZ
              ),
              4
            );
          }
        }
      }
    }
  });

  test('changing the camera height allocates nothing: no array grown, no typed array made, the storage written in place', () => {
    const sky = skyOf('metalworld_2');
    const into = createPackedFogBands();
    const positive = into.positive;
    const negative = into.negative;
    const counts = { pushes: 0, typedArrays: 0 };
    const push = Array.prototype.push;
    const Original = globalThis.Float32Array;

    // A counter, not a heap reading: the collector decides when a heap reading moves, so it cannot tell the two
    // paths apart. Every band the old path made went through `push`, and the packed storage is a `Float32Array`.
    /** Counts the calls that grow an array. */
    Array.prototype.push = function counted(
      this: unknown[],
      ...items: never[]
    ) {
      counts.pushes += 1;

      return push.apply(this, items);
    };
    /** Counts the typed arrays made. */
    globalThis.Float32Array = class Counted extends Original {
      /** Counts, then builds as the original does. */
      constructor(...args: ConstructorParameters<typeof Original>) {
        super(...args);
        counts.typedArrays += 1;
      }
    };

    try {
      // The control: the old path (`buildFogBands`, `packBands`) is seen by the counters.
      const old = buildFogBands(sky.fogVolumes, 30);

      packBands(old.positive);
      expect(counts.pushes).toBeGreaterThan(0);
      expect(counts.typedArrays).toBe(1);

      counts.pushes = 0;
      counts.typedArrays = 0;

      for (let round = 0; round < 50_000; round += 1) {
        buildFogBandsInto(sky.fogVolumes, (round % 97) - 20.5, into);
      }

      expect(counts).toEqual({ pushes: 0, typedArrays: 0 });
    } finally {
      Array.prototype.push = push;
      globalThis.Float32Array = Original;
    }

    expect(into.positive).toBe(positive);
    expect(into.negative).toBe(negative);
  });
});
