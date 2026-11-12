// T-193 oracle, unit part: the environment the renderer reads from the content pack is world_1's cited constants
// unchanged, and every value it reads for world_1 and iceland is the value on its line of the `.mis` (re-read here).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  packTextureUrl,
  readMapEnvironment,
  skyManifestRoute,
  terrainMaterialPath,
  terrainRoute
} from './map-environment.ts';
import { WORLD_1_VISIBLE_DISTANCE } from './nameplate-rules.ts';
import { WORLD_1_SUN_FLARE } from './world-effects.ts';
import {
  WORLD_1_EMPTY_SQUARES,
  WORLD_1_SKY,
  WORLD_1_SQUARE_SIZE,
  WORLD_1_SUN,
  WORLD_1_WATER
} from './world-environment.ts';
import { countFogVolumes } from './world-fog-volumes.ts';
import { WORLD_1_FOLIAGE } from './world-foliage.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const MISSIONS = join(ROOT, 'work/scripts/decompiled/base/data/missions');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const missionsPresent =
  existsSync(join(MISSIONS, 'world_1.mis')) &&
  existsSync(join(MISSIONS, 'iceland.mis')) &&
  existsSync(join(MISSIONS, 'Islands.mis')) &&
  existsSync(join(MISSIONS, 'world_5.mis')) &&
  existsSync(join(MISSIONS, 'world_4.mis'));

/** The environment of a map, which must read. */
const environmentOf = (mapId: string) => {
  const environment = readMapEnvironment(content, mapId);

  if (environment instanceof Error) throw environment;

  return environment;
};

describe('world_1 read from the content equals its cited constants', () => {
  const world = environmentOf('world_1');

  test('sky, sun, water, flare and foliage', () => {
    expect(world.sky).toEqual(WORLD_1_SKY);
    expect(world.sun).toEqual(WORLD_1_SUN);
    // The cited constants plus the fields T-226 reads: world_1's block names no environment map or specular mask (the
    // mission file has no such line), and sets `liquidType` (:872) and `surfaceOpacity` (:876).
    expect(world.water).toEqual({
      ...WORLD_1_WATER,
      envMapOverTexture: '',
      envMapUnderTexture: '',
      liquidType: 'OceanWater',
      name: 'River',
      specularMaskTexture: '',
      surfaceOpacity: 0.75
    });
    expect(world.flare).toEqual(WORLD_1_SUN_FLARE);
    expect(world.foliage).toEqual(WORLD_1_FOLIAGE);
    expect(world.sky.visibleDistance).toBe(WORLD_1_VISIBLE_DISTANCE);
  });

  test('terrain placement and routes', () => {
    expect(world.terrain.emptySquares).toEqual([...WORLD_1_EMPTY_SQUARES]);
    expect(world.terrain.squareSize).toBe(WORLD_1_SQUARE_SIZE);
    expect(world.terrain.position).toEqual([-1024, -1024]);
    expect(terrainRoute(world)).toBe('/world_1.ter');
    expect(skyManifestRoute(world.sky)).toBe('/environment/sky_day.json');
    // world_1's routes are the ones the renderer used before T-193.
    expect(terrainMaterialPath('base/data/terrains/stone')).toBe(
      'data/terrains/stone.webp'
    );
    expect(packTextureUrl('data/terrains/stone.ktx2')).toBe(
      '/__dev/textures/stone.ktx2'
    );
    expect(world.precipitation).toEqual([]);
    expect(world.movie?.fileName).toBe('base/data/movies/dirigible2.mv');
  });
});

describe('iceland reads from the content', () => {
  const iceland = environmentOf('iceland');

  test('the snow map has its own sun, water, sky list and no foliage', () => {
    expect(iceland.sun.azimuth).toBe(20);
    expect(iceland.sun.elevation).toBe(15);
    expect(iceland.sun.color).toEqual([0.8, 0.8, 0.9]);
    expect(iceland.sun.ambient).toEqual([0.4, 0.4, 0.4]);
    expect(iceland.sky.materialList).toBe('data/skies/sky_iceland.dml');
    expect(skyManifestRoute(iceland.sky)).toBe('/environment/sky_iceland.json');
    expect(iceland.water?.position).toEqual([-208, -416, 9.2075]);
    expect(iceland.water?.scale).toEqual([1024, 1024, 50]);
    expect(iceland.foliage).toBeUndefined();
    expect(iceland.flare?.input.sunElevation).toBe(35);
    expect(terrainRoute(iceland)).toBe('/iceland.ter');
    // The `.ter` names `base/data/textures/snow`, which the pack wrote under `textures/` (T-192).
    expect(terrainMaterialPath('base/data/textures/snow')).toBe(
      'data/textures/snow.webp'
    );
    expect(packTextureUrl('data/textures/snow.ktx2')).toBe(
      '/__dev/data/textures/snow.ktx2'
    );
  });

  test('the hooks for T-194 and T-196 carry the mission objects', () => {
    expect(iceland.movie?.name).toBe('dirigible8');
    expect(iceland.staticShapes.map((shape) => shape.dataBlock)).toEqual([
      'outdoorflash',
      'outdoorflash'
    ]);
    expect(iceland.precipitation).toHaveLength(1);
    expect(iceland.precipitation[0]?.object.name).toBe('Rainz');
    expect(iceland.precipitation[0]?.datablock?.name).toBe('HeavyRain');
  });

  test('an unknown map is an error, not world_1', () => {
    expect(readMapEnvironment(content, 'nowhere')).toBeInstanceOf(Error);
  });
});

describe('Islands reads from the content (T-232)', () => {
  const islands = environmentOf('Islands');

  test('the islands have their own sun, sky list, translucent water and the three fog volumes', () => {
    // `Islands.mis:47-56` (Sun), `:17-45` (Sky), `:311-340` (WaterBlock), `:779` (fxSunLight).
    expect(islands.sun.azimuth).toBe(240);
    expect(islands.sun.elevation).toBe(25);
    expect(islands.sun.color).toEqual([0.7, 0.7, 0.7]);
    expect(islands.sun.ambient).toEqual([0.3, 0.3, 0.3]);
    expect(islands.sky.materialList).toBe('data/skies/sky_day.dml');
    expect(skyManifestRoute(islands.sky)).toBe('/environment/sky_day.json');
    expect(islands.sky.visibleDistance).toBe(1000);
    expect(islands.sky.fogDistance).toBe(100);
    expect(
      islands.sky.fogVolumes.map((volume) => volume.visibleDistance)
    ).toEqual([100, 300, 300]);
    expect(islands.water?.position).toEqual([-624, 32, -559.4]);
    expect(islands.water?.scale).toEqual([2048, 2048, 800]);
    expect(islands.water?.useDepthMap).toBe(false);
    expect(islands.flare?.input.sunElevation).toBe(35);
    expect(terrainRoute(islands)).toBe('/Islands.ter');
    expect(islands.movie?.name).toBe('dirigible7');
    expect(islands.precipitation).toHaveLength(0);
  });
});

/** The fields of the first block opened by `header`, keyed in lower case, with their 1-based line numbers. */
const block = (lines: readonly string[], header: string) => {
  const start = lines.findIndex((line) => line.includes(header));
  const fields = new Map<string, { line: number; value: string }>();

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (/^ {2}};/.test(line)) break;

    const match = /^\s+(\w+)\s*=\s*"(.*)";/.exec(line);

    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1].toLowerCase(), { line: index + 1, value: match[2] });
    }
  }

  return { fields, line: start + 1 };
};

/** The numbers of a space-separated value. */
const numbers = (value: string | undefined) =>
  (value ?? '').split(/\s+/).map(Number);

/** Where each map's blocks start (`docs/research/second-map.md`, "Renderer environment"). */
const BLOCK_LINES = {
  iceland: { fxSunLight: 416, sky: 18, sun: 49, terrain: 59, water: 473 },
  Islands: { fxSunLight: 779, sky: 17, sun: 47, terrain: 57, water: 311 },
  world_1: { fxSunLight: 808, sky: 18, sun: 49, terrain: 60, water: 865 },
  // world_4: the first WaterBlock is `Magma_1`; `Magma_2` is read in its own test.
  world_4: { fxSunLight: 312, sky: 18, sun: 48, terrain: 58, water: 515 },
  // world_5 has no fxSunLight (`block` reports line 0 for an absent header).
  world_5: { fxSunLight: 0, sky: 17, sun: 47, terrain: 57, water: 530 }
} as const;

describe.skipIf(!missionsPresent)(
  'every value read for each map is on its line of the .mis',
  () => {
    for (const mapId of [
      'world_1',
      'iceland',
      'Islands',
      'world_5',
      'world_4'
    ] as const) {
      test(mapId, () => {
        const lines = readFileSync(
          join(MISSIONS, `${mapId}.mis`),
          'utf8'
        ).split('\n');
        const environment = environmentOf(mapId);
        const at = BLOCK_LINES[mapId];
        const sky = block(lines, 'new Sky(Sky)');
        const sun = block(lines, 'new Sun(');
        const flare = block(lines, 'new fxSunLight(');
        const water = block(lines, 'new WaterBlock(');
        const terrain = block(lines, 'new TerrainBlock(Terrain)');
        /** A field's value, which must exist. */
        const value = (of: ReturnType<typeof block>, key: string): string => {
          const field = of.fields.get(key.toLowerCase());

          expect(field).toBeDefined();

          return field?.value ?? '';
        };

        expect([
          sky.line,
          sun.line,
          flare.line,
          water.line,
          terrain.line
        ]).toEqual([at.sky, at.sun, at.fxSunLight, at.water, at.terrain]);

        // Sky.
        expect(value(sky, 'materialList')).toBe(
          `~/${environment.sky.materialList}`
        );
        expect(Number(value(sky, 'visibleDistance'))).toBe(
          environment.sky.visibleDistance
        );
        expect(Number(value(sky, 'fogDistance'))).toBe(
          environment.sky.fogDistance
        );
        expect(numbers(value(sky, 'fogColor')).slice(0, 3)).toEqual([
          ...environment.sky.fogColor
        ]);
        // Every volume `Sky::onAdd` counts (until a visible distance of -1 or 0, at most three), with its storm flag.
        const fogLines = [1, 2, 3].map((index) =>
          numbers(value(sky, `fogVolume${String(index)}`))
        );

        expect(environment.sky.fogVolumes.length).toBe(
          countFogVolumes(fogLines.map((line) => line[0] ?? -1))
        );
        for (const [index, volume] of environment.sky.fogVolumes.entries()) {
          expect([
            volume.visibleDistance,
            volume.minHeight,
            volume.maxHeight
          ]).toEqual(fogLines[index] ?? []);
          expect(
            value(sky, `fogStorm${String(index + 1)}`) === '1' ? 0 : 1
          ).toBe(volume.percentage);
        }
        expect(value(sky, 'noRenderBans') === '1').toBe(
          environment.sky.noRenderBans
        );
        expect(value(sky, 'renderBottomTexture') === '1').toBe(
          environment.sky.renderBottomTexture
        );
        expect(value(sky, 'useSkyTextures') === '1').toBe(
          environment.sky.useSkyTextures
        );

        // Sun.
        expect(Number(value(sun, 'azimuth'))).toBe(environment.sun.azimuth);
        expect(Number(value(sun, 'elevation'))).toBe(environment.sun.elevation);
        expect(numbers(value(sun, 'color')).slice(0, 3)).toEqual([
          ...environment.sun.color
        ]);
        expect(numbers(value(sun, 'ambient')).slice(0, 3)).toEqual([
          ...environment.sun.ambient
        ]);

        // WaterBlock.
        const w = environment.water;

        if (w === undefined) throw new Error('no WaterBlock read');

        expect(numbers(value(water, 'position'))).toEqual([...w.position]);
        expect(numbers(value(water, 'scale'))).toEqual([...w.scale]);
        expect(Number(value(water, 'ShoreDepth'))).toBe(w.shoreDepth);
        expect(Number(value(water, 'DepthGradient'))).toBe(w.depthGradient);
        expect(Number(value(water, 'MinAlpha'))).toBe(w.minAlpha);
        expect(Number(value(water, 'MaxAlpha'))).toBe(w.maxAlpha);
        expect(Number(value(water, 'DistortMag'))).toBe(w.distortMagnitude);
        expect(Number(value(water, 'DistortTime'))).toBe(w.distortTime);
        expect(Number(value(water, 'DistortGridScale'))).toBe(
          w.distortGridScale
        );
        expect(Number(value(water, 'envMapIntensity'))).toBe(w.envMapIntensity);
        expect(Number(value(water, 'FlowAngle'))).toBe(w.flowAngle);
        expect(Number(value(water, 'FlowRate'))).toBe(w.flowRate);
        expect(Number(value(water, 'specularPower'))).toBe(w.specularPower);
        expect(numbers(value(water, 'specularColor'))).toEqual([
          ...w.specularColor
        ]);
        expect(Number(value(water, 'SurfaceParallax'))).toBe(w.surfaceParallax);
        expect(Number(value(water, 'TessShore'))).toBe(w.tessellationShore);
        expect(Number(value(water, 'TessSurface'))).toBe(w.tessellationSurface);
        expect(Number(value(water, 'waveMagnitude'))).toBe(w.waveMagnitude);
        expect(value(water, 'UseDepthMask') === '1').toBe(w.useDepthMap);
        expect(value(water, 'removeWetEdges') === '1').toBe(w.removeWetEdges);
        expect(value(water, 'surfaceTexture')).toBe(`~/${w.surfaceTexture}`);
        expect(value(water, 'ShoreTexture')).toBe(`~/${w.shoreTexture}`);

        // fxSunLight: a map without one (world_5) has no flare, and the reader leaves it undefined.
        if (at.fxSunLight === 0) {
          expect(environment.flare).toBeUndefined();
          expect(lines.some((line) => line.includes('new fxSunLight('))).toBe(
            false
          );
        } else {
          const flareDesc = environment.flare;

          if (flareDesc === undefined) throw new Error('no fxSunLight read');

          const { input } = flareDesc;

          expect(value(flare, 'LocalFlareBitmap')).toBe(
            `~/data/${flareDesc.bitmap}`
          );
          expect(Number(value(flare, 'SunAzimuth'))).toBe(input.sunAzimuth);
          expect(Number(value(flare, 'SunElevation'))).toBe(input.sunElevation);
          expect(Number(value(flare, 'Brightness'))).toBe(
            input.brightnessStatic
          );
          expect(Number(value(flare, 'FlareSize'))).toBe(input.flareSize);
          expect(Number(value(flare, 'MinBrightness'))).toBe(
            input.brightness.min
          );
          expect(Number(value(flare, 'MaxBrightness'))).toBe(
            input.brightness.max
          );
          expect(Number(value(flare, 'MinSize'))).toBe(input.size.min);
          expect(value(flare, 'LockToRealSun') === '1').toBe(
            input.lockToRealSun
          );
        }

        // TerrainBlock: the placement the content carries, the detail texture the content carries (T-224).
        expect(Number(value(terrain, 'squareSize'))).toBe(
          environment.terrain.squareSize
        );
        expect(numbers(value(terrain, 'emptySquares'))).toEqual([
          ...environment.terrain.emptySquares
        ]);
        expect(numbers(value(terrain, 'position')).slice(0, 2)).toEqual([
          ...environment.terrain.position
        ]);
        expect(value(terrain, 'terrainFile')).toBe(
          `./${environment.terrain.terrainFile}`
        );
        expect(value(terrain, 'detailTexture')).toBe(
          `~/${environment.terrain.detailTexture ?? ''}`
        );
      });
    }
  }
);

describe('world_5 reads from the content (T-233)', () => {
  const metal = environmentOf('world_5');

  test('the metal world has its own space sky, an elevation-170 sun, no flare and the acid water', () => {
    // `world_5.mis:17-46` (Sky), `:47-56` (Sun), `:530-567` (WaterBlock).
    expect(metal.sun.azimuth).toBe(59);
    expect(metal.sun.elevation).toBe(170);
    expect(metal.sun.color).toEqual([0.85, 0.85, 0.75]);
    expect(metal.sun.ambient).toEqual([0.4, 0.4, 0.4]);
    expect(metal.sky.materialList).toBe('data/skies/sky_space.dml');
    expect(skyManifestRoute(metal.sky)).toBe('/environment/sky_space.json');
    expect(metal.sky.visibleDistance).toBe(500);
    expect(metal.sky.fogDistance).toBe(400);
    expect(metal.sky.fogColor).toEqual([0.67, 0.53, 0.28]);
    // Volume 1 `300 0 5`; volumes 2 and 3 are `0 0 0` (visible distance 0 ends the list, `Sky::onAdd`).
    expect(
      metal.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight
      ])
    ).toEqual([[300, 0, 5]]);
    expect(metal.flare).toBeUndefined();
    // The Botzin-only water fields (`world_5.mis:555-562`) are no registered field of the engine: the reader holds none.
    for (const key of [
      'extent',
      'floodFill',
      'params0',
      'seedPoints',
      'textureSize'
    ]) {
      expect(metal.water).not.toHaveProperty(key);
    }
    expect(metal.water?.name).toBe('Acid');
    expect(metal.water?.position).toEqual([-336, -864, -66.2687]);
    expect(metal.water?.scale).toEqual([1024, 1024, 100]);
    expect(metal.water?.liquidType).toBe('OceanWater');
    expect(metal.water?.useDepthMap).toBe(true);
    expect(metal.water?.surfaceOpacity).toBe(0.75);
    expect(metal.water?.specularMaskTexture).toBe('data/textures/water_green');
    expect(metal.terrain.detailTexture).toBe('data/terrains/detail2');
    expect(terrainRoute(metal)).toBe('/world_5.ter');
    expect(metal.movie?.name).toBe('dirigible5');
    expect(metal.precipitation).toHaveLength(0);
  });

  test('an elevation past 90 degrees is the stock sun vector, not a clamp', () => {
    // Stock `Sun` (`terrain/sun.cc:95-99`): `Yaw = degToRad(clamp(azimuth, 0, 359))`, `Pitch = degToRad(clamp(elevation,
    // -360, 360))`, `getVectorFromAngles` (`math/mathUtils.cc:112-128`) rotates (0, 1, 0) by `EulerF(-pitch, 0, 0)` then by
    // `EulerF(0, 0, yaw)` (rows of `m_matF_set_euler_C`, `math/mMath_C.cc:203-227` for x and its z counterpart), and the
    // light travels along `-vector`. Botzin registers `azimuth` and `elevation` as stock does (`bin:0x612cc0`, `world-lighting.md`).
    const pitch = (170 * Math.PI) / 180;
    const yaw = (59 * Math.PI) / 180;
    // Rotation about x by -pitch, row-major: row 1 = (0, cos, sin), row 2 = (0, -sin, cos) with sin = sin(-pitch).
    const sx = Math.sin(-pitch);
    const cx = Math.cos(-pitch);
    const afterX = [0, cx, -sx];
    // Rotation about z by yaw: x' = cos * x + sin * y, y' = -sin * x + cos * y.
    const vector = [
      Math.cos(yaw) * (afterX[0] ?? 0) + Math.sin(yaw) * (afterX[1] ?? 0),
      -Math.sin(yaw) * (afterX[0] ?? 0) + Math.cos(yaw) * (afterX[1] ?? 0),
      afterX[2] ?? 0
    ];

    // The sun sits 10 degrees above the horizon on the far side of azimuth 59 (z = sin 170 > 0): the light goes down.
    expect(vector[2]).toBeCloseTo(Math.sin(pitch), 12);
    expect(vector[2]).toBeGreaterThan(0);
    for (const [axis, value] of metal.sun.direction.entries()) {
      expect(value).toBeCloseTo(-(vector[axis] ?? Number.NaN), 12);
    }
    expect(metal.sun.direction[2]).toBeLessThan(0);
    // Not the mission's stale `direction` line (`world_5.mis:51 "0.57735 0.57735 -0.57735"`), which no registered field reads.
    expect(metal.sun.direction[0]).not.toBeCloseTo(0.57735, 2);
  });
});

describe('world_4 reads from the content (T-234)', () => {
  const lava = environmentOf('world_4');

  test('the volcano has its red sky, a low sun, lava detail terrain and two lava blocks', () => {
    // `world_4.mis:18-47` (Sky), `:48-57` (Sun), `:58-70` (TerrainBlock), `:312` (fxSunLight), `:515-576` (WaterBlock x 2).
    expect(lava.sun.azimuth).toBe(120);
    expect(lava.sun.elevation).toBe(19);
    expect(lava.sun.color).toEqual([0.7, 0.7, 0.65]);
    expect(lava.sun.ambient).toEqual([0.4, 0.4, 0.3]);
    expect(lava.sky.materialList).toBe('data/skies/sky_redsky.dml');
    expect(skyManifestRoute(lava.sky)).toBe('/environment/sky_redsky.json');
    expect(lava.sky.visibleDistance).toBe(500);
    expect(lava.sky.fogDistance).toBe(300);
    expect(lava.sky.fogColor).toEqual([0.65, 0.337, 0]);
    // Volume 1 `20 190 197`; volumes 2 and 3 are `0 0 0` (visible distance 0 ends the list, `Sky::onAdd`).
    expect(
      lava.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight
      ])
    ).toEqual([[20, 190, 197]]);
    expect(lava.terrain.detailTexture).toBe('data/terrains/lavadetail');
    expect(terrainRoute(lava)).toBe('/world_4.ter');
    expect(lava.terrain.emptySquares).toEqual([
      99_744, 443_522, 443_778, 444_034
    ]);
    expect(lava.movie?.name).toBe('dirigible4');
    expect(lava.precipitation).toHaveLength(0);
  });

  test('both blocks are lava, drawn without the depth mask, and only the first block is `water`', () => {
    const [one, two] = lava.waters;

    expect(lava.waters).toHaveLength(2);
    expect(lava.water).toBe(one);
    expect(one?.name).toBe('Magma_1');
    expect(one?.position).toEqual([-512, -512, 90]);
    expect(one?.scale).toEqual([2048, 2048, 102]);
    expect(one?.removeWetEdges).toBe(false);
    expect(two?.name).toBe('Magma_2');
    expect(two?.position).toEqual([0, -288, 221.504]);
    expect(two?.scale).toEqual([128, 128, 40]);
    expect(two?.removeWetEdges).toBe(true);
    for (const block of [one, two]) {
      expect(block?.liquidType).toBe('Lava');
      expect(block?.useDepthMap).toBe(false);
      expect(block?.surfaceTexture).toBe('data/textures/lavapool');
      expect(block?.waveMagnitude).toBe(1);
    }
  });

  test('every Magma_2 value is on its line of the .mis, and raiseLevelAmount is not read', () => {
    if (!missionsPresent) return;
    const lines = readFileSync(join(MISSIONS, 'world_4.mis'), 'utf8').split(
      '\n'
    );
    const magma = block(lines, 'new WaterBlock(Magma_2)');
    const two = lava.waters[1];

    expect(magma.line).toBe(547);
    expect(numbers(magma.fields.get('position')?.value)).toEqual([
      ...(two?.position ?? [])
    ]);
    expect(numbers(magma.fields.get('scale')?.value)).toEqual([
      ...(two?.scale ?? [])
    ]);
    expect(magma.fields.get('liquidtype')?.value).toBe(two?.liquidType);
    expect(magma.fields.get('removewetedges')?.value).toBe('1');
    // `raiseLevelAmount` (`world_4.mis:544`) is read only by `updateCataclism` (`game.cs:309`), off with `useCataclism 0`.
    expect(lava.water).not.toHaveProperty('raiseLevelAmount');
    expect(lava.water).not.toHaveProperty('raiseLevelMinTime');
  });
});

describe('every map of the content reads (T-224)', () => {
  const maps = Object.keys(
    (content as { maps: Record<string, unknown> }).maps
  ).sort();

  test('the content holds the nine terrain missions', () => {
    expect(maps).toEqual([
      'Islands',
      'deadcolony',
      'iceland',
      'metalworld_2',
      'swamp',
      'world_1',
      'world_3',
      'world_4',
      'world_5'
    ]);
  });

  test('WaterBlock is optional and every block is read', () => {
    const waterCount = Object.fromEntries(
      maps.flatMap((map) => {
        const environment = readMapEnvironment(content, map);

        // `metalworld_2` is refused for its fog volumes (T-204), a refusal that is not this task's.
        return environment instanceof Error
          ? []
          : [[map, environment.waters.length]];
      })
    );

    expect(waterCount.deadcolony).toBe(0);
    expect(environmentOf('deadcolony').water).toBeUndefined();
    expect(waterCount.world_4).toBe(2);
    const lava = environmentOf('world_4');

    expect(lava.water).toBe(lava.waters[0]);
    expect(waterCount.world_1).toBe(1);
    expect(environmentOf('world_1').waters).toEqual([
      environmentOf('world_1').water as never
    ]);
  });

  test('the detail texture comes from the content and stays absent when the mission sets none', () => {
    expect(environmentOf('world_1').terrain.detailTexture).toBe(
      'data/terrains/detail1'
    );
    expect(environmentOf('world_4').terrain.detailTexture).toBe(
      'data/terrains/lavadetail'
    );
    expect(environmentOf('swamp').terrain.detailTexture).toBeUndefined();
  });

  test('a content with no detail texture field reads without one', () => {
    const stripped = JSON.parse(JSON.stringify(content)) as {
      environments: Record<string, Record<string, unknown>>;
    };

    delete stripped.environments.world_1?.terrainDetailTexture;

    const environment = readMapEnvironment(stripped, 'world_1');

    expect(environment instanceof Error).toBe(false);
    expect(
      environment instanceof Error ? 0 : environment.terrain.detailTexture
    ).toBeUndefined();
  });
});
