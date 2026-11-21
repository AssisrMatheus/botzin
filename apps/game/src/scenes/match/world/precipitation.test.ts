// T-196 oracle, unit part: iceland's `Precipitation(Rainz)` and `PrecipitationData(HeavyRain)` are read with the values
// on their lines (`iceland.mis:640-657`, `environment.cs:1-8`, re-read here when `work/` has the scripts), world_1 has
// none, and the CPU halves of the stock rule (`precipitation.cc`: the first fill, the camera box, the wind, the wrap)
// give the engine's values. The drops' material is the one the Classic row 2 audit accepts.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { float, materialColor } from 'three/tsl';
import { Texture } from 'three/webgpu';

import {
  type PrecipitationDesc,
  readMapEnvironment
} from '../../../render-kit/world/map-environment.ts';
import {
  createPrecipitation,
  dropCount,
  fillDrops,
  PRECIPITATION_SEED,
  precipitationBox,
  precipitationWind,
  wrapAxis
} from './precipitation.ts';

const ROOT = join(import.meta.dir, '../../../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const SCRIPTS = join(ROOT, 'work/scripts/decompiled/base');
const MISSION = join(SCRIPTS, 'data/missions/iceland.mis');
const DATABLOCKS = join(SCRIPTS, 'server/environment.cs');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));

/** The precipitation rules of a map, which must read. */
const rulesOf = (mapId: string) => {
  const environment = readMapEnvironment(content, mapId);

  if (environment instanceof Error) throw environment;

  return environment.precipitation.map((entry) => entry.rule);
};

const [rule] = rulesOf('iceland') as [PrecipitationDesc];

describe('the precipitation read from the content', () => {
  test('world_1 has none, so nothing is drawn there', () => {
    expect(rulesOf('world_1')).toEqual([]);
  });

  test("iceland's Rainz with HeavyRain and the sky's windEffectPrecipitation", () => {
    expect(rule).toEqual({
      boxHeight: 50,
      boxWidth: 50,
      doCollision: false,
      dropSize: 0.75,
      dropTexture: 'data/environment/rain',
      maxMass: 45,
      maxSpeed: 0.3,
      maxTurbulence: 0.1,
      minMass: 35,
      minSpeed: 0.1,
      name: 'Rainz',
      numDrops: 1500,
      rotateWithCamVel: true,
      snow: true,
      turbulenceSpeed: 0.2,
      useTrueBillboards: false,
      useTurbulence: false,
      windEffect: true
    });
    expect(dropCount(rule)).toBe(1500);
  });
});

/** The value of `key = "..."` on the line `line` (1-based) of a script, or `undefined`. */
const fieldOnLine = (lines: readonly string[], line: number, key: string) =>
  new RegExp(`^\\s+${key}\\s*=\\s*"(.*)";`).exec(lines[line - 1] ?? '')?.[1];

describe.skipIf(!existsSync(MISSION) || !existsSync(DATABLOCKS))(
  'every value is the one on its line of the scripts',
  () => {
    test('iceland.mis:640-657 and environment.cs:1-8', () => {
      const mission = readFileSync(MISSION, 'utf8').split('\n');
      const datablocks = readFileSync(DATABLOCKS, 'utf8').split('\n');

      expect(mission[639]).toContain('new Precipitation(Rainz)');
      expect(fieldOnLine(mission, 644, 'dataBlock')).toBe('HeavyRain');
      expect(Number(fieldOnLine(mission, 645, 'minSpeed'))).toBe(rule.minSpeed);
      expect(Number(fieldOnLine(mission, 646, 'maxSpeed'))).toBe(rule.maxSpeed);
      expect(Number(fieldOnLine(mission, 647, 'minMass'))).toBe(rule.minMass);
      expect(Number(fieldOnLine(mission, 648, 'maxMass'))).toBe(rule.maxMass);
      expect(Number(fieldOnLine(mission, 649, 'maxTurbulence'))).toBe(
        rule.maxTurbulence
      );
      expect(Number(fieldOnLine(mission, 650, 'turbulenceSpeed'))).toBe(
        rule.turbulenceSpeed
      );
      expect(fieldOnLine(mission, 651, 'rotateWithCamVel')).toBe('1');
      expect(fieldOnLine(mission, 652, 'useTurbulence')).toBe('0');
      expect(Number(fieldOnLine(mission, 653, 'numDrops'))).toBe(rule.numDrops);
      expect(Number(fieldOnLine(mission, 654, 'boxWidth'))).toBe(rule.boxWidth);
      expect(Number(fieldOnLine(mission, 655, 'boxHeight'))).toBe(
        rule.boxHeight
      );
      expect(fieldOnLine(mission, 656, 'doCollision')).toBe('0');
      expect(fieldOnLine(mission, 42, 'windEffectPrecipitation')).toBe('1');
      expect(datablocks[0]).toContain('datablock PrecipitationData(HeavyRain)');
      expect(fieldOnLine(datablocks, 2, 'dropTexture')).toBe(
        '~/data/environment/rain'
      );
      expect(Number(fieldOnLine(datablocks, 4, 'dropSize'))).toBe(
        rule.dropSize
      );
      expect(fieldOnLine(datablocks, 6, 'useTrueBillboards')).toBe('0');
    });
  }
);

describe('the stock rule, CPU half', () => {
  test('the first fill draws each drop in spawnNewDrop order, inside the stock ranges, the same for the same seed', () => {
    const first = fillDrops(rule, PRECIPITATION_SEED);
    const again = fillDrops(rule, PRECIPITATION_SEED);
    const other = fillDrops(rule, PRECIPITATION_SEED + 1);

    expect(first.count).toBe(1500);
    expect(first.motion.length).toBe(1500 * 4);
    expect([...again.motion]).toEqual([...first.motion]);
    expect([...again.look]).toEqual([...first.look]);
    expect([...other.motion]).not.toEqual([...first.motion]);

    const tiles = new Set<number>();

    for (let index = 0; index < first.count; index += 1) {
      const [x = 0, y = 0, z = 0, speed = 0] = first.motion.subarray(
        index * 4,
        index * 4 + 4
      );
      const [mass = 0, tile = 0, phase = 0, respawns = 0] = first.look.subarray(
        index * 4,
        index * 4 + 4
      );

      expect(speed).toBeGreaterThanOrEqual(0.1 - 1e-6);
      expect(speed).toBeLessThanOrEqual(0.3 + 1e-6);
      for (const value of [x, y]) {
        expect(Math.abs(value)).toBeLessThanOrEqual(25);
      }
      expect(Math.abs(z)).toBeLessThanOrEqual(25);
      expect(mass).toBeGreaterThanOrEqual(35 - 1e-4);
      expect(mass).toBeLessThanOrEqual(45 + 1e-4);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(Math.PI * 2 + 1e-6);
      expect(Number.isInteger(tile)).toBe(true);
      expect(respawns).toBe(0);
      tiles.add(tile);
    }

    // `(U32)(r * 15.5)`: every tile of the 4 x 4 atlas, never 16.
    expect([...tiles].toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: 16 }, (_, index) => index)
    );
  });

  test('the box is boxWidth x boxWidth x boxHeight around the eye, a quarter of its size along the view', () => {
    const min: [number, number, number] = [0, 0, 0];
    const max: [number, number, number] = [0, 0, 0];

    precipitationBox(rule, [100, 200, 30], [0, 1, 0], min, max);
    expect(min).toEqual([75, 187.5, 5]);
    expect(max).toEqual([125, 237.5, 55]);
    precipitationBox(rule, [0, 0, 0], [0.6, 0, -0.8], min, max);
    expect(min).toEqual([-17.5, -25, -35]);
    expect(max).toEqual([32.5, 25, 15]);
  });

  test('snow follows horizontal sim wind and liquid drops use the original negated sky wind', () => {
    const wind: [number, number, number] = [9, 9, 9];

    precipitationWind(rule, [0.478338, -2.96162, 3], wind);
    expect(wind).toEqual([0.478338, -2.96162, 0]);
    precipitationWind({ ...rule, snow: false }, [0.478338, -2.96162, 0], wind);
    expect(wind).toEqual([-0.478338, 2.96162, -0]);
    precipitationWind({ ...rule, windEffect: false }, [1, 2, 3], wind);
    expect(wind).toEqual([0, 0, 0]);
  });

  test("the wrap equals wrapDrop's while loops", () => {
    /** `wrapDrop`'s loops for one axis (`precipitation.h:188-199`). */
    const loops = (start: number, min: number, max: number, size: number) => {
      let value = start;

      if (value < min) {
        while (value < min) value += size;
      } else if (value > max) {
        while (value > max) value -= size;
      }

      return value;
    };

    for (const value of [
      -180, -76, -75, -74.5, 0, 74.9, 75, 75.5, 126, 310.25
    ]) {
      expect(wrapAxis(value, -25, 25, 50)).toBeCloseTo(
        loops(value, -25, 25, 50),
        9
      );
    }
  });
});

describe('the drops as drawn', () => {
  test('one instanced draw of 1500 drops, a node material the Classic audit accepts, client only', () => {
    const environment = readMapEnvironment(content, 'iceland');
    if (environment instanceof Error) throw environment;
    if (environment.terrain === undefined)
      throw new Error('iceland has no terrain');
    const drops = createPrecipitation(
      rule,
      new Texture(),
      undefined,
      undefined,
      {
        heights: new Uint16Array(256 * 256),
        terrain: environment.terrain,
        waters: environment.waters
      }
    );
    expect(drops.mesh.children).toHaveLength(0);
    const material = drops.mesh.material;

    expect(drops.count).toBe(1500);
    expect(drops.mesh.geometry.instanceCount).toBe(1500);
    expect(drops.mesh.name).toBe('precipitation');
    expect(drops.mesh.frustumCulled).toBe(false);
    // Row 2: a node material whose colour is the default `materialColor` (not a custom graph), with the scene's fog.
    expect(material.isNodeMaterial).toBe(true);
    expect(material.colorNode).toBe(materialColor);
    expect(material.fog).toBe(true);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    const classicPosition = material.positionNode;
    const classicOpacity = material.opacityNode;

    drops.setSnowLook({
      contact: float(1),
      powderGrainSize: float(0.085),
      powderLifetime: float(0.36),
      powderLift: float(0.18),
      powderOpacity: float(0.9),
      powderSpread: float(0.36),
      powderWindResponse: float(0.018),
      sizeSpread: float(0.55),
      sway: float(0.45)
    });
    expect(material.positionNode).not.toBe(classicPosition);
    expect(material.opacityNode).not.toBe(classicOpacity);
    expect(material.depthTest).toBe(true);
    const powder = drops.mesh.getObjectByName('snow:powder');
    expect(powder).toBeDefined();
    drops.setSnowLook();
    expect(drops.mesh.children).toHaveLength(0);
    expect(material.positionNode).toBe(classicPosition);
    expect(material.opacityNode).toBe(classicOpacity);
    drops.dispose();
  });
});
