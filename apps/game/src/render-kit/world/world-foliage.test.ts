import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORLD_1_MISSION } from './world-environment.ts';
import { WORLD_1_FOLIAGE } from './world-foliage.ts';

const MISSION = join(
  import.meta.dir,
  '../../../../..',
  'work/scripts/decompiled',
  WORLD_1_MISSION
);
const present = existsSync(MISSION);

/** The `key = "value";` lines of the first block that starts with `header`. */
const fieldsOf = (text: string, header: string) => {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.includes(header));
  const fields = new Map<string, { line: number; value: string }>();

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';

    if (/^ {4}};/.test(line)) {
      break;
    }

    const match = /^\s+(\w+)\s*=\s*"(.*)";/.exec(line);

    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1], { line: index + 1, value: match[2] });
    }
  }

  return { fields, start: start + 1 };
};

describe.skipIf(!present)(
  'world_1 foliage constants match the fxFoliageReplicator in world_1.mis',
  () => {
    const { fields, start } = fieldsOf(
      readFileSync(MISSION, 'utf8'),
      'new fxFoliageReplicator(Foliage)'
    );
    /** The numeric value of one mission field. */
    const number = (key: string) => Number(fields.get(key)?.value);
    /** Whether one mission field is `1`. */
    const flag = (key: string) => fields.get(key)?.value === '1';

    test('the object is at line 316 and every number and flag is the mission value', () => {
      expect(start).toBe(316);
      const checks: [
        keyof typeof WORLD_1_FOLIAGE,
        string,
        'flag' | 'number'
      ][] = [
        ['allowOnTerrain', 'AllowOnTerrain', 'flag'],
        ['allowOnInteriors', 'AllowOnInteriors', 'flag'],
        ['allowOnStatics', 'AllowOnStatics', 'flag'],
        ['allowOnWater', 'AllowOnWater', 'flag'],
        ['allowWaterSurface', 'AllowWaterSurface', 'flag'],
        ['allowedTerrainSlope', 'AllowedTerrainSlope', 'number'],
        ['alphaCutoff', 'AlphaCutoff', 'number'],
        ['fadeInRegion', 'FadeInRegion', 'number'],
        ['fadeOutRegion', 'FadeOutRegion', 'number'],
        ['fixAspectRatio', 'FixAspectRatio', 'flag'],
        ['fixSizeToMax', 'FixSizeToMax', 'flag'],
        ['foliageCount', 'FoliageCount', 'number'],
        ['foliageRetries', 'FoliageRetries', 'number'],
        ['groundAlpha', 'GroundAlpha', 'number'],
        ['hideFoliage', 'HideFoliage', 'flag'],
        ['innerRadiusX', 'InnerRadiusX', 'number'],
        ['innerRadiusY', 'InnerRadiusY', 'number'],
        ['lightOn', 'LightOn', 'flag'],
        ['maxHeight', 'MaxHeight', 'number'],
        ['maxWidth', 'MaxWidth', 'number'],
        ['minHeight', 'MinHeight', 'number'],
        ['minWidth', 'MinWidth', 'number'],
        ['offsetZ', 'OffsetZ', 'number'],
        ['outerRadiusX', 'OuterRadiusX', 'number'],
        ['outerRadiusY', 'OuterRadiusY', 'number'],
        ['randomFlip', 'RandomFlip', 'flag'],
        ['seed', 'Seed', 'number'],
        ['swayOn', 'SwayOn', 'flag'],
        ['useCulling', 'UseCulling', 'flag'],
        ['viewClosest', 'ViewClosest', 'number'],
        ['viewDistance', 'ViewDistance', 'number']
      ];
      const wrong = checks
        .filter(([key, name, kind]) =>
          kind === 'flag'
            ? WORLD_1_FOLIAGE[key] !== flag(name)
            : WORLD_1_FOLIAGE[key] !== number(name)
        )
        .map(
          ([key, name]) =>
            `${key} vs ${name} (line ${String(fields.get(name)?.line)})`
        );

      expect(wrong).toEqual([]);
      expect(Array.from<number>(WORLD_1_FOLIAGE.position)).toEqual(
        (fields.get('position')?.value ?? '').split(' ').map(Number)
      );
      expect(Array.from<number>(WORLD_1_FOLIAGE.rotation)).toEqual(
        (fields.get('rotation')?.value ?? '').split(' ').map(Number)
      );
      expect<string>(WORLD_1_FOLIAGE.foliageFile).toBe(
        (fields.get('FoliageFile')?.value ?? '').replace('~/', '')
      );
    });

    test('world_1 places exactly one replicator and no fxShapeReplicator', () => {
      const text = readFileSync(MISSION, 'utf8');

      expect(text.match(/new fx\w+\(/g)).toEqual([
        'new fxFoliageReplicator(',
        'new fxSunLight('
      ]);
    });
  }
);
