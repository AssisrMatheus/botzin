import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EnvironmentError, parseSkyManifest } from './environment.ts';

const PACK = join(
  import.meta.dir,
  '../../../../..',
  'work/converted/data/skies/sky_day.json'
);

describe('sky material list', () => {
  test('the six-face layout names five drawn faces and counts cloud layers after the environment map', () => {
    /** Wraps a file name as a manifest entry. */
    const entry = (file: string) => ({ file });
    const manifest = parseSkyManifest({
      textures: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) =>
        entry(`data/skies/${name}.webp`)
      )
    });

    expect(manifest).toMatchObject({ cloudLayers: 0 });
    expect(manifest instanceof Error ? [] : manifest.faces).toHaveLength(5);
  });

  test('a list shorter than six faces and an environment map is refused', () => {
    expect(parseSkyManifest({ textures: [{ file: 'a' }] })).toBeInstanceOf(
      EnvironmentError
    );
    expect(parseSkyManifest({})).toBeInstanceOf(EnvironmentError);
    expect(parseSkyManifest({ textures: [{ file: 1 }] })).toBeInstanceOf(
      EnvironmentError
    );
  });

  test.skipIf(!existsSync(PACK))(
    "world_1's converted sky_day.json has seven entries, so no cloud layer (sky.cc:1242)",
    () => {
      const manifest = parseSkyManifest(JSON.parse(readFileSync(PACK, 'utf8')));

      expect(manifest).toMatchObject({ cloudLayers: 0 });
      expect(manifest instanceof Error ? [] : manifest.faces).toEqual([
        'data/skies/sky_01.webp',
        'data/skies/sky_02.webp',
        'data/skies/sky_03.webp',
        'data/skies/sky_04.webp',
        'data/skies/sky_05.webp'
      ]);
    }
  );
});
