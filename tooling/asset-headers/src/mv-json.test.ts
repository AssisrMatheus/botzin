import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { findFrequencyTable } from './huffman.ts';
import { movieToJson } from './mv-json.ts';
import { decodeMv } from './mv.ts';
import { AssetParseError, createReader } from './reader.ts';

const root = resolve(import.meta.dir, '../../..');
const movie = join(root, 'work/assets/data/movies/dirigible2.mv');
const executable = join(root, 'work/unpacked/botzin.patch.exe');
const available = existsSync(movie) && existsSync(executable);

describe('movie JSON for the port (needs work/assets and work/unpacked)', () => {
  test.skipIf(!available)(
    'dirigible2.mv keeps its nine transform keys and five script keys',
    () => {
      const tracks = decodeMv(createReader(readFileSync(movie)), {
        huffmanFrequencies: findFrequencyTable(readFileSync(executable))
      });

      expect(tracks instanceof AssetParseError).toBe(false);

      if (tracks instanceof AssetParseError) {
        return;
      }

      const json = movieToJson(tracks, 'data/movies/dirigible2.mv');
      const [actor] = json.actors;

      expect(json).toMatchObject({ format: 'botzin-movie', msPerTick: 32 });
      expect(actor?.slot).toBe(0);
      expect(
        actor?.keys.filter((key) => key.kind === 'transform')
      ).toHaveLength(9);
      expect(actor?.keys.filter((key) => key.kind === 'script')).toHaveLength(
        5
      );
      expect(JSON.parse(JSON.stringify(json))).toEqual(json);
    }
  );
});
