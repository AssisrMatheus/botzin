import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  WORLD_1_EMPTY_SQUARES,
  WORLD_1_MISSION,
  WORLD_1_SKY,
  WORLD_1_SQUARE_SIZE,
  WORLD_1_SUN,
  WORLD_1_WATER
} from './world-environment.ts';

const MISSION = join(
  import.meta.dir,
  '../../../../..',
  'work/scripts/decompiled',
  WORLD_1_MISSION
);
const present = existsSync(MISSION);

/** The `key = "value";` lines of the first block that starts with `header`, with the file's line numbers. */
const block = (text: string, header: string) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.includes(header));
  const fields = new Map<string, { line: number; value: string }>();

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (/^ {2}};/.test(line)) {
      break;
    }

    const match = /^\s+(\S+)\s*=\s*"(.*)";/.exec(line);

    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1], { line: index + 1, value: match[2] });
    }
  }

  return { fields, line: start + 1 };
};

/** The numbers in a space-separated value. */
const numbers = (value: string | undefined) =>
  (value ?? '').split(/\s+/).map(Number);

describe.skipIf(!present)(
  'world_1 sky and water constants match world_1.mis',
  () => {
    const text = present ? readFileSync(MISSION, 'utf8') : '';

    test('Sky', () => {
      const sky = block(text, 'new Sky(Sky)');
      /** Reads one field of the Sky block. */
      const get = (key: string) => sky.fields.get(key)?.value;

      expect(sky.line).toBe(18);
      expect(get('materialList')).toBe(`~/${WORLD_1_SKY.materialList}`);
      expect(Number(get('visibleDistance'))).toBe(WORLD_1_SKY.visibleDistance);
      expect(Number(get('fogDistance'))).toBe(WORLD_1_SKY.fogDistance);
      expect(numbers(get('fogColor')).slice(0, 3)).toEqual([
        ...WORLD_1_SKY.fogColor
      ]);
      expect(numbers(get('fogVolume1'))).toEqual(
        WORLD_1_SKY.fogVolumes.flatMap((volume) => [
          volume.visibleDistance,
          volume.minHeight,
          volume.maxHeight
        ])
      );
      // `fogStorm1` makes volume 1 a storm volume, which starts at percentage 0 (`sky.cc:132`).
      expect(get('fogStorm1') === '1' ? 0 : 1).toBe(
        WORLD_1_SKY.fogVolumes[0].percentage
      );
      expect(get('useSkyTextures') === '1').toBe(WORLD_1_SKY.useSkyTextures);
      expect(get('renderBottomTexture') === '1').toBe(
        WORLD_1_SKY.renderBottomTexture
      );
      expect(get('noRenderBans') === '1').toBe(WORLD_1_SKY.noRenderBans);
    });

    test('Sun', () => {
      const sun = block(text, 'new Sun()');

      // The engine's `Sun` has no `direction` field (`bin:0x612cc0`); the light derives from azimuth and elevation.
      expect(Number(sun.fields.get('azimuth')?.value)).toBe(
        WORLD_1_SUN.azimuth
      );
      expect(Number(sun.fields.get('elevation')?.value)).toBe(
        WORLD_1_SUN.elevation
      );
      expect(numbers(sun.fields.get('color')?.value).slice(0, 3)).toEqual([
        ...WORLD_1_SUN.color
      ]);
      expect(numbers(sun.fields.get('ambient')?.value).slice(0, 3)).toEqual([
        ...WORLD_1_SUN.ambient
      ]);
      expect(WORLD_1_SUN.direction[2]).toBeCloseTo(-Math.sin(Math.PI / 7.2), 6);
      expect(WORLD_1_SUN.direction[0]).toBeGreaterThan(0);
    });

    test('WaterBlock', () => {
      const water = block(text, 'new WaterBlock(River)');
      /** Reads one field of the WaterBlock. */
      const get = (key: string) => water.fields.get(key)?.value;
      /** Reads one numeric field of the WaterBlock. */
      const num = (key: string) => Number(get(key));

      expect(water.line).toBe(865);
      expect(numbers(get('position'))).toEqual([...WORLD_1_WATER.position]);
      expect(numbers(get('scale'))).toEqual([...WORLD_1_WATER.scale]);
      expect(num('DistortMag')).toBe(WORLD_1_WATER.distortMagnitude);
      expect(num('DistortTime')).toBe(WORLD_1_WATER.distortTime);
      expect(num('DistortGridScale')).toBe(WORLD_1_WATER.distortGridScale);
      expect(num('DepthGradient')).toBe(WORLD_1_WATER.depthGradient);
      expect(num('envMapIntensity')).toBe(WORLD_1_WATER.envMapIntensity);
      expect(num('FlowAngle')).toBe(WORLD_1_WATER.flowAngle);
      expect(num('FlowRate')).toBe(WORLD_1_WATER.flowRate);
      expect(num('MaxAlpha')).toBe(WORLD_1_WATER.maxAlpha);
      expect(num('MinAlpha')).toBe(WORLD_1_WATER.minAlpha);
      expect(num('ShoreDepth')).toBe(WORLD_1_WATER.shoreDepth);
      expect(numbers(get('specularColor'))).toEqual([
        ...WORLD_1_WATER.specularColor
      ]);
      expect(num('specularPower')).toBe(WORLD_1_WATER.specularPower);
      expect(num('SurfaceParallax')).toBe(WORLD_1_WATER.surfaceParallax);
      expect(get('surfaceTexture')).toBe(`~/${WORLD_1_WATER.surfaceTexture}`);
      expect(get('ShoreTexture')).toBe(`~/${WORLD_1_WATER.shoreTexture}`);
      expect(num('TessShore')).toBe(WORLD_1_WATER.tessellationShore);
      expect(num('TessSurface')).toBe(WORLD_1_WATER.tessellationSurface);
      expect(get('UseDepthMask') === '1').toBe(WORLD_1_WATER.useDepthMap);
      expect(num('waveMagnitude')).toBe(WORLD_1_WATER.waveMagnitude);
      expect(get('removeWetEdges') === '1').toBe(WORLD_1_WATER.removeWetEdges);
      // The fields the stock class does not declare, so the engine ignores them (the water has no environment map).
      for (const key of [
        'envMapTexture',
        'extent',
        'floodFill',
        'params0',
        'seedPoints',
        'textureSize'
      ]) {
        expect(water.fields.has(key)).toBe(true);
      }
    });

    test('Terrain', () => {
      const terrain = block(text, 'new TerrainBlock(Terrain)');

      expect(numbers(terrain.fields.get('emptySquares')?.value)).toEqual([
        ...WORLD_1_EMPTY_SQUARES
      ]);
      expect(Number(terrain.fields.get('squareSize')?.value)).toBe(
        WORLD_1_SQUARE_SIZE
      );
    });
  }
);
