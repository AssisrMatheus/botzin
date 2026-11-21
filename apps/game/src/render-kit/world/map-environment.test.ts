// T-193 oracle, unit part: the environment the renderer reads from the content pack is world_1's cited constants
// unchanged, and every value it reads for world_1 and iceland is the value on its line of the `.mis` (re-read here).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { countFogVolumes } from '../stack/world-fog-volumes.ts';
import {
  packTextureUrl,
  readMapEnvironment,
  skyManifestRoute,
  terrainMaterialPath,
  terrainRoute
} from './map-environment.ts';
import {
  WORLD_1_EMPTY_SQUARES,
  WORLD_1_SKY,
  WORLD_1_SQUARE_SIZE,
  WORLD_1_SUN,
  WORLD_1_WATER
} from './world-environment.ts';
import { WORLD_1_FOLIAGE } from './world-foliage.ts';

const ROOT = join(import.meta.dir, '../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const MISSIONS = join(ROOT, 'work/scripts/decompiled/base/data/missions');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const missionsPresent =
  existsSync(join(MISSIONS, 'world_1.mis')) &&
  existsSync(join(MISSIONS, 'iceland.mis')) &&
  existsSync(join(MISSIONS, 'Islands.mis')) &&
  existsSync(join(MISSIONS, 'world_5.mis')) &&
  existsSync(join(MISSIONS, 'world_4.mis')) &&
  existsSync(join(MISSIONS, 'metalworld_2.mis')) &&
  existsSync(join(MISSIONS, 'swamp.mis')) &&
  existsSync(join(MISSIONS, 'world_3.mis'));

/** The environment of a map, which must read. */
const environmentOf = (mapId: string) => {
  const environment = readMapEnvironment(content, mapId);

  if (environment instanceof Error) throw environment;
  if (environment.terrain === undefined)
    throw new Error(`${mapId} unexpectedly has no terrain`);

  return { ...environment, terrain: environment.terrain };
};

describe('world_1 read from the content equals its cited constants', () => {
  const world = environmentOf('world_1');

  test('sky, sun, water and foliage', () => {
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
    expect(world.foliage).toEqual(WORLD_1_FOLIAGE);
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
  // metalworld_2 has no fxSunLight; its one WaterBlock is `Acid`.
  metalworld_2: { fxSunLight: 0, sky: 17, sun: 47, terrain: 57, water: 297 },
  // swamp has no fxSunLight either.
  swamp: { fxSunLight: 0, sky: 17, sun: 47, terrain: 57, water: 1156 },
  world_1: { fxSunLight: 808, sky: 18, sun: 49, terrain: 60, water: 865 },
  // world_3: one WaterBlock (`Water`), an fxSunLight, and an `fxFoliageReplicator(kelp)`.
  world_3: { fxSunLight: 573, sky: 17, sun: 47, terrain: 57, water: 371 },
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
      'world_4',
      'metalworld_2',
      'swamp',
      'world_3'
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
        // A mission with no `detailTexture` field (swamp) reads as no detail texture (the engine's default is a null name).
        if (environment.terrain.detailTexture === undefined) {
          expect(terrain.fields.has('detailtexture')).toBe(false);
        } else {
          expect(value(terrain, 'detailTexture')).toBe(
            `~/${environment.terrain.detailTexture}`
          );
        }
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

describe('swamp reads from the content (T-235)', () => {
  const swamp = environmentOf('swamp');

  test('the swamp has its night sky, an elevation-170 sun, a live fog volume, brown water and a Lightning', () => {
    // `swamp.mis:17-46` (Sky), `:47-56` (Sun), `:57-66` (TerrainBlock), `:1156-1193` (WaterBlock), `:1430-1444` (Lightning).
    expect(swamp.sun.azimuth).toBe(180);
    expect(swamp.sun.elevation).toBe(170);
    expect(swamp.sun.color).toEqual([0.45, 0.4, 1]);
    expect(swamp.sun.ambient).toEqual([0.2, 0.2, 0.2]);
    expect(swamp.sky.materialList).toBe('data/skies/sky_nightsky.dml');
    expect(skyManifestRoute(swamp.sky)).toBe('/environment/sky_nightsky.json');
    expect(swamp.sky.visibleDistance).toBe(500);
    expect(swamp.sky.fogDistance).toBe(200);
    expect(swamp.sky.fogColor).toEqual([0.4, 0.4, 0.5]);
    // Volume 1 `15 10 41` with `fogStorm1 0` (live); volumes 2 and 3 are `0 0 0` (visible distance 0 ends the list).
    expect(
      swamp.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight,
        volume.percentage
      ])
    ).toEqual([[15, 10, 41, 1]]);
    expect(swamp.flare).toBeUndefined();
    expect(terrainRoute(swamp)).toBe('/swamp.ter');
    expect(swamp.terrain.emptySquares).toEqual([
      99_744, 443_522, 443_778, 444_034
    ]);
    expect(swamp.water?.name).toBe('swamp_water');
    expect(swamp.water?.position).toEqual([-336, -864, -59.6687]);
    expect(swamp.water?.scale).toEqual([1024, 1024, 100]);
    expect(swamp.water?.liquidType).toBe('OceanWater');
    expect(swamp.water?.surfaceTexture).toBe('data/textures/water_brown');
    expect(swamp.water?.specularMaskTexture).toBe('data/textures/water_brown');
    expect(swamp.waters).toHaveLength(1);
    expect(swamp.movie?.name).toBe('dirigible6');
    expect(swamp.precipitation).toHaveLength(0);
    expect(swamp.lightning).toHaveLength(1);
    expect(swamp.lightning[0]).toMatchObject({
      boltStartRadius: 20,
      chanceToHitTarget: 1,
      color: [1, 1, 1, 1],
      fadeColor: [0.1, 0.1, 1, 1],
      name: 'LightBoltz',
      position: [13.985, -344.408, 387.7],
      scale: [500, 500, 800],
      strikeRadius: 30,
      strikesPerMinute: 5,
      strikeWidth: 0.5,
      useFog: true
    });
  });

  test('the missing detailTexture field is no detail texture: the engine default is a null name', () => {
    // `swamp.mis:57-66` sets no `detailTexture`. The constructor of `TerrainBlock` (`bin:0x61ac9e`, `mov [esi+0x2f0], ebx` with
    // `ebx` 0, next to the field `detailTexture` registered at `bin:0x617bce..0x617bd3` with offset `0x2f0`, type 9 (filename))
    // leaves the name null, as stock `terrData.cc:62 mDetailTextureName = NULL`; `onAdd` (`bin:0x61bac2..0x61bb04`:
    // `test eax, eax` and `cmp byte [eax], 0`) builds the detail texture handle (`DetailTexture`, type 0xa, into `+0x2f4`)
    // only for a non-empty name (stock `terrData.cc:854`). So swamp's terrain has no detail pass, and the reader invents none.
    expect(swamp.terrain.detailTexture).toBeUndefined();
    expect(
      readFileSync(join(MISSIONS, 'swamp.mis'), 'utf8').includes(
        'detailTexture'
      )
    ).toBe(false);
  });

  test('an elevation past 90 degrees is the stock sun vector, as on world_5', () => {
    // Stock `Sun` (`terrain/sun.cc:95-99`) and `getVectorFromAngles` (`math/mathUtils.cc:112-128`): the sun is
    // (cos P sin A, cos P cos A, sin P) and the light its negative. Azimuth 180, elevation 170: sin A 0, cos A -1.
    const pitch = (170 * Math.PI) / 180;
    const yaw = (180 * Math.PI) / 180;
    const vector = [
      Math.cos(pitch) * Math.sin(yaw),
      Math.cos(pitch) * Math.cos(yaw),
      Math.sin(pitch)
    ];

    for (const [axis, value] of swamp.sun.direction.entries()) {
      expect(value).toBeCloseTo(-(vector[axis] ?? Number.NaN), 12);
    }
    expect(swamp.sun.direction[2]).toBeLessThan(0);
    // Not the mission's stale `direction` line (`swamp.mis:51 "0.57735 0.57735 -0.57735"`), which no registered field reads.
    expect(swamp.sun.direction[0]).not.toBeCloseTo(0.57735, 2);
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

describe('metalworld_2 reads from the content (T-237)', () => {
  const metal = environmentOf('metalworld_2');

  test('the green sky, three stacked fog volumes, the Acid water and no flare', () => {
    // `metalworld_2.mis:17-46` (Sky), `:47-56` (Sun), `:57-66` (TerrainBlock), `:297-334` (WaterBlock), `:495-513` (Movie).
    expect(metal.sun.azimuth).toBe(59);
    expect(metal.sun.elevation).toBe(45);
    expect(metal.sun.color).toEqual([0.7, 0.7, 0.7]);
    expect(metal.sun.ambient).toEqual([0.2, 0.25, 0.2]);
    expect(metal.sky.materialList).toBe('data/skies/sky_greenclouds.dml');
    expect(skyManifestRoute(metal.sky)).toBe(
      '/environment/sky_greenclouds.json'
    );
    expect(metal.sky.visibleDistance).toBe(1200);
    expect(metal.sky.fogDistance).toBe(1000);
    expect(metal.sky.fogColor).toEqual([0.4, 0.7, 0.4]);
    // Three live volumes (`fogVolume1..3`, visible distance, minimum and maximum height), none a storm (`fogStorm1..3 = 0`).
    expect(
      metal.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight,
        volume.percentage
      ])
    ).toEqual([
      [100, 0, 20, 1],
      [200, 20, 40, 1],
      [100, 40, 60, 1]
    ]);
    expect(metal.flare).toBeUndefined();
    expect(metal.terrain.detailTexture).toBe('data/terrains/detail2');
    expect(terrainRoute(metal)).toBe('/metalworld_2.ter');
    expect(metal.terrain.emptySquares).toEqual([
      99_744, 443_522, 443_778, 444_034
    ]);
    expect(metal.movie?.name).toBe('dirigible5');
    expect(metal.precipitation).toHaveLength(0);
    expect(metal.lightning).toHaveLength(0);
    expect(metal.waters).toHaveLength(1);
    expect(metal.water?.name).toBe('Acid');
    expect(metal.water?.position).toEqual([-336, -864, -66.2687]);
    expect(metal.water?.scale).toEqual([2048, 2048, 100]);
    expect(metal.water?.liquidType).toBe('OceanWater');
    expect(metal.water?.surfaceTexture).toBe('data/textures/water_green');
    expect(metal.water?.useDepthMap).toBe(true);
    expect(metal.staticShapes.map((shape) => shape.dataBlock)).toEqual([
      'outdoorflash',
      'outdoorflash'
    ]);
  });

  test('the fog volumes, the movie pivot and the outdoorflash statics are on their lines of the .mis', () => {
    if (!missionsPresent) return;
    const lines = readFileSync(
      join(MISSIONS, 'metalworld_2.mis'),
      'utf8'
    ).split('\n');
    const sky = block(lines, 'new Sky(Sky)');

    for (const [index, volume] of metal.sky.fogVolumes.entries()) {
      const n = String(index + 1);

      expect(numbers(sky.fields.get(`fogvolume${n}`)?.value)).toEqual([
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight
      ]);
      expect(sky.fields.get(`fogvolumecolor${n}`)?.value).toBe(
        '0.400000 0.700000 0.400000 1.000000'
      );
      expect(sky.fields.get(`fogstorm${n}`)?.value).toBe('0');
      expect(sky.fields.get(`fogvolume${n}`)?.line).toBe(34 + index);
    }
    expect(sky.fields.has('fogvolume4')).toBe(false);
    // The pivot's `position` is the line after its header (`:498-499`); `block` ends at a two-space `};`, so a nested block's fields would be overwritten by the Actor's.
    const pivotLine = lines.findIndex((line) =>
      line.includes('new MoviePivot(')
    );

    expect(pivotLine + 1).toBe(498);
    expect(numbers(lines[pivotLine + 1]?.split('"')[1])).toEqual([
      ...(metal.movie?.pivot.position ?? [])
    ]);
    // `outdoor_1` is nested (`:282-288`), so read its lines directly: its `position` follows the header.
    const flashLine = lines.findIndex((line) =>
      line.includes('new StaticShape(outdoor_1)')
    );

    expect(flashLine + 1).toBe(282);
    expect(numbers(lines[flashLine + 1]?.split('"')[1])).toEqual([
      ...(metal.staticShapes[0]?.position ?? [])
    ]);
    expect(lines[flashLine + 4]).toContain('dataBlock = "outdoorflash"');
  });
});

describe('deadcolony reads from the content (T-238)', () => {
  const dead = environmentOf('deadcolony');
  const present = existsSync(join(MISSIONS, 'deadcolony.mis'));
  /** The fields of the object whose header line contains `header`, to its own `};` (the 'block' helper ends at a two-space `};`, so a nested object runs on). */
  const object = (lines: readonly string[], header: string) => {
    const start = lines.findIndex((line) => line.includes(header));
    const fields = new Map<string, { line: number; value: string }>();

    for (let index = start + 1; index < lines.length; index += 1) {
      const line = lines[index] ?? '';

      if (line.trim() === '};') break;

      const match = /^\s+(\w+(?:\["\d"\])?)\s*=\s*"(.*)";/.exec(line);

      if (match?.[1] !== undefined && match[2] !== undefined) {
        fields.set(match[1].toLowerCase(), {
          line: index + 1,
          value: match[2]
        });
      }
    }

    return { fields, line: start + 1 };
  };

  test('the dead colony sky, three cloud layers, one live fog volume, the BlendMode 2 flare, a Lightning and no water', () => {
    // `deadcolony.mis:16-45` (Sky), `:46-55` (Sun), `:56-66` (TerrainBlock), `:280-336` (fxSunLight), `:535-548` (Lightning).
    expect(dead.sun.azimuth).toBe(30);
    expect(dead.sun.elevation).toBe(60);
    expect(dead.sun.color).toEqual([0.58, 0.58, 0.55]);
    expect(dead.sun.ambient).toEqual([0.1, 0.1, 0.1]);
    expect(dead.sky.materialList).toBe('data/skies/deadcolony/sky_wz.dml');
    expect(dead.sky.visibleDistance).toBe(800);
    expect(dead.sky.fogDistance).toBe(55);
    expect(dead.sky.fogColor).toEqual([0.43, 0.43, 0.35]);
    expect(
      dead.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight,
        volume.percentage
      ])
    ).toEqual([[700, 0, 700, 1]]);
    // The three cloud layers (T-231): heights, speeds and the wind that sets their scroll direction.
    expect(dead.sky.cloudHeightPer).toEqual([0.5, 0.2, 0.1]);
    expect(dead.sky.cloudSpeed).toEqual([0.011, 0.015, 0.004]);
    expect(dead.sky.wind).toEqual([-3.28942, -5.01794]);
    expect(dead.sky.noRenderBans).toBe(false);
    expect(dead.sky.renderBottomTexture).toBe(false);
    expect(dead.flare?.blendMode).toBe(2);
    expect(dead.flare?.enabled).toBe(true);
    expect(dead.flare?.input.lockToRealSun).toBe(true);
    expect(dead.flare?.input.brightnessStatic).toBe(5);
    expect(dead.flare?.input.flareSize).toBe(2);
    expect(dead.flare?.input.fadeTime).toBe(1);
    expect(dead.flare?.flareThirdPerson).toBe(true);
    expect(dead.flare?.bitmap).toBe('lighting/lightFalloffMono');
    expect(dead.terrain.detailTexture).toBe('data/terrains/detail1');
    expect(terrainRoute(dead)).toBe('/deadcolony.ter');
    // No `emptySquares` (T-224) and no WaterBlock.
    expect(dead.terrain.emptySquares).toEqual([]);
    expect(dead.waters).toHaveLength(0);
    expect(dead.water).toBeUndefined();
    expect(dead.lightning).toHaveLength(1);
    expect(dead.precipitation).toHaveLength(0);
    expect(dead.staticShapes.map((shape) => shape.dataBlock)).toEqual([]);
  });

  test('every value above is on its line of the .mis', () => {
    if (!present) return;
    const lines = readFileSync(join(MISSIONS, 'deadcolony.mis'), 'utf8').split(
      '\n'
    );
    const sky = object(lines, 'new Sky(Sky)');
    const sun = object(lines, 'new Sun(');
    const flare = object(lines, 'new fxSunLight(SkyGlobe3)');
    const terrain = object(lines, 'new TerrainBlock(Terrain)');
    const storm = object(lines, 'new Lightning(LightBoltz)');
    /** A field's value, which must exist. */
    const value = (of: ReturnType<typeof object>, key: string): string => {
      const field = of.fields.get(key.toLowerCase());

      expect(field).toBeDefined();

      return field?.value ?? '';
    };

    expect([sky.line, sun.line, terrain.line, flare.line]).toEqual([
      16, 46, 56, 280
    ]);
    expect(value(sky, 'materialList')).toBe(`~/${dead.sky.materialList}`);
    expect(Number(value(sky, 'visibleDistance'))).toBe(
      dead.sky.visibleDistance
    );
    expect(Number(value(sky, 'fogDistance'))).toBe(dead.sky.fogDistance);
    expect(numbers(value(sky, 'fogColor')).slice(0, 3)).toEqual([
      ...dead.sky.fogColor
    ]);
    expect(numbers(value(sky, 'fogVolume1'))).toEqual([700, 0, 700]);
    expect(value(sky, 'fogStorm1')).toBe('0');
    expect(numbers(value(sky, 'fogVolume2'))).toEqual([0, 0, 0]);
    expect(numbers(value(sky, 'fogVolume3'))).toEqual([0, 0, 0]);
    expect(sky.fields.has('fogvolume4')).toBe(false);
    expect(
      [0, 1, 2].map((index) =>
        Number(value(sky, `cloudHeightPer["${String(index)}"]`))
      )
    ).toEqual([...dead.sky.cloudHeightPer]);
    expect(
      [1, 2, 3].map((index) => Number(value(sky, `cloudSpeed${String(index)}`)))
    ).toEqual([...dead.sky.cloudSpeed]);
    expect(numbers(value(sky, 'windVelocity')).slice(0, 2)).toEqual([
      ...dead.sky.wind
    ]);
    expect(value(sky, 'noRenderBans')).toBe('0');
    expect(value(sky, 'renderBottomTexture')).toBe('0');
    expect(Number(value(sun, 'azimuth'))).toBe(dead.sun.azimuth);
    expect(Number(value(sun, 'elevation'))).toBe(dead.sun.elevation);
    expect(numbers(value(sun, 'color')).slice(0, 3)).toEqual([
      ...dead.sun.color
    ]);
    expect(numbers(value(sun, 'ambient')).slice(0, 3)).toEqual([
      ...dead.sun.ambient
    ]);
    expect(Number(value(flare, 'BlendMode'))).toBe(
      dead.flare?.blendMode ?? Number.NaN
    );
    expect(Number(value(flare, 'Brightness'))).toBe(
      dead.flare?.input.brightnessStatic ?? Number.NaN
    );
    expect(value(flare, 'LocalFlareBitmap')).toBe(
      `~/data/${dead.flare?.bitmap ?? ''}`
    );
    expect(terrain.fields.has('emptysquares')).toBe(false);
    expect(value(terrain, 'detailTexture')).toBe(
      `~/${dead.terrain.detailTexture ?? ''}`
    );
    expect(Number(value(terrain, 'squareSize'))).toBe(dead.terrain.squareSize);
    expect(storm.line).toBe(535);
    expect(numbers(value(storm, 'position'))).toEqual([
      ...(dead.lightning[0]?.position ?? [])
    ]);
    expect(lines.some((line) => line.includes('new WaterBlock('))).toBe(false);
    expect(lines.some((line) => line.includes('new Trigger('))).toBe(false);
  });
});

describe('every map of the content reads (T-224)', () => {
  const maps = Object.keys(
    (content as { maps: Record<string, unknown> }).maps
  ).sort();

  test('the content holds all ten missions', () => {
    expect(maps).toEqual([
      'Islands',
      'deadcolony',
      'iceland',
      'metalworld_2',
      'swamp',
      'world_1',
      'world_2',
      'world_3',
      'world_4',
      'world_5'
    ]);
  });

  test('the interior-only mission loads its own sky and scenery without terrain', () => {
    const space = readMapEnvironment(content, 'world_2');

    if (space instanceof Error) throw space;
    expect(space.terrain).toBeUndefined();
    expect(terrainRoute(space)).toBeUndefined();
    expect(space.waters).toEqual([]);
    expect(space.sky.materialList).toBe('data/skies/sky_cosmo.dml');
    expect(space.sky.renderBottomTexture).toBe(true);
    expect(space.staticShapes.map((item) => item.shape)).toContain(
      '~/data/shapes/scene/station_part1.dts'
    );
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
      environment instanceof Error ? 0 : environment.terrain?.detailTexture
    ).toBeUndefined();
  });
});

describe('world_3 reads from the content (T-236)', () => {
  const sea = environmentOf('world_3');

  test('the water world has its own sky fog, a blue-green sun and one translucent ocean block', () => {
    // `world_3.mis:17-46` (Sky), `:47-56` (Sun), `:57-69` (TerrainBlock), `:371-400` (WaterBlock), `:573` (fxSunLight).
    expect(sea.sun.azimuth).toBe(240);
    expect(sea.sun.elevation).toBe(25);
    expect(sea.sun.color).toEqual([0.4, 0.6, 0.7]);
    expect(sea.sun.ambient).toEqual([0.1, 0.2, 0.4]);
    expect(sea.sky.materialList).toBe('data/skies/sky_day.dml');
    expect(skyManifestRoute(sea.sky)).toBe('/environment/sky_day.json');
    expect(sea.sky.visibleDistance).toBe(1000);
    expect(sea.sky.fogDistance).toBe(100);
    expect(sea.sky.fogColor).toEqual([0, 0.5, 1]);
    // Volume 1 `100 0 75`; volumes 2 and 3 are `300 150 150` (`world_3.mis:36-38`): three volumes, as `Sky::onAdd` counts.
    expect(
      sea.sky.fogVolumes.map((volume) => [
        volume.visibleDistance,
        volume.minHeight,
        volume.maxHeight
      ])
    ).toEqual([
      [100, 0, 75],
      [300, 150, 150],
      [300, 150, 150]
    ]);
    expect(sea.terrain.detailTexture).toBe('data/terrains/detail1');
    expect(terrainRoute(sea)).toBe('/world_3.ter');
    expect(sea.terrain.emptySquares).toEqual([99_744]);
    expect(sea.waters).toHaveLength(1);
    expect(sea.water?.name).toBe('Water');
    expect(sea.water?.position).toEqual([-624, 32, -508.2]);
    expect(sea.water?.scale).toEqual([2048, 2048, 800]);
    // The surface is `position.z + scale.z` (`waterBlock.cc:123`): every spawn (z 134 to 148) is far under it.
    expect(
      (sea.water?.position[2] ?? 0) + (sea.water?.scale[2] ?? 0)
    ).toBeCloseTo(291.8, 6);
    expect(sea.water?.liquidType).toBe('OceanWater');
    expect(sea.water?.useDepthMap).toBe(false);
    expect(sea.water?.surfaceOpacity).toBe(0.4);
    expect(sea.water?.envMapOverTexture).toBe('data/skies/sky_05');
    expect(sea.precipitation).toHaveLength(0);
    expect(sea.staticShapes.map((shape) => shape.dataBlock)).toEqual([
      'outdoorflash',
      'outdoorflash'
    ]);
  });

  test('the kelp replicator and the whale movie are read from their lines', () => {
    if (!missionsPresent) return;
    const lines = readFileSync(join(MISSIONS, 'world_3.mis'), 'utf8').split(
      '\n'
    );
    const kelp = block(lines, 'new fxFoliageReplicator(kelp)');
    /** The kelp field's value on its `.mis` line. */
    const field = (key: string) => kelp.fields.get(key.toLowerCase())?.value;
    const foliage = sea.foliage;

    // `world_3.mis:630-681`: placed on water (not on the terrain, interiors or statics), not at the surface.
    expect(kelp.line).toBe(630);
    expect(foliage?.allowOnTerrain).toBe(field('AllowOnTerrain') === '1');
    expect(foliage?.allowOnWater).toBe(field('AllowOnWater') === '1');
    expect(foliage?.allowWaterSurface).toBe(field('AllowWaterSurface') === '1');
    expect(foliage?.allowOnInteriors).toBe(field('AllowOnInteriors') === '1');
    expect(foliage?.allowOnStatics).toBe(field('AllowOnStatics') === '1');
    expect([
      foliage?.allowOnTerrain,
      foliage?.allowOnWater,
      foliage?.allowWaterSurface
    ]).toEqual([false, true, false]);
    expect(foliage?.foliageCount).toBe(Number(field('FoliageCount')));
    expect(`~/${foliage?.foliageFile ?? ''}`).toBe(
      field('FoliageFile') ?? '<missing>'
    );
    expect(foliage?.allowedTerrainSlope).toBe(
      Number(field('AllowedTerrainSlope'))
    );

    // `world_3.mis:834-871`: two `Movie` objects, both on `whaleActorData`; the reader returns the first (whale1).
    const movies = lines.filter((line) => line.includes('new Movie('));

    expect(movies).toHaveLength(2);
    const whale = block(lines, 'new Movie(whale1)');

    expect(whale.line).toBe(834);
    expect(sea.movie?.name).toBe('whale1');
    expect(sea.movie?.fileName).toBe(whale.fields.get('filename')?.value);
    expect(sea.movie?.actor.dataBlock).toBe('whaleActorData');
    expect(sea.movie?.actor.lengthTicks).toBe(1471);
  });
});
