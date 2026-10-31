import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { findFrequencyTable } from './huffman.ts';
import { inspectBytes } from './inspect.ts';
import { AssetParseError } from './reader.ts';

const root = resolve(import.meta.dir, '../../..');
const movies = join(root, 'work/assets/data/movies');
const executable = join(root, 'work/unpacked/botzin.patch.exe');
const available = existsSync(movies) && existsSync(executable);

describe('the 11 original .mv files (needs work/assets and work/unpacked)', () => {
  test.skipIf(!available)(
    'T-013 oracle: every file decodes to the last byte, strings included',
    () => {
      const huffmanFrequencies = findFrequencyTable(readFileSync(executable));
      const files = readdirSync(movies).filter((name) => name.endsWith('.mv'));

      expect(files).toHaveLength(11);

      for (const name of files) {
        const result = inspectBytes(name, readFileSync(join(movies, name)), {
          huffmanFrequencies
        });

        expect(result instanceof AssetParseError ? result.message : 'ok').toBe(
          'ok'
        );
      }
    }
  );

  test.skipIf(!available)('dirigible2.mv: keys and script text', () => {
    const result = inspectBytes(
      'dirigible2.mv',
      readFileSync(join(movies, 'dirigible2.mv')),
      { huffmanFrequencies: findFrequencyTable(readFileSync(executable)) }
    );

    expect(result).toMatchObject({
      fields: {
        durationMs: 38_400,
        interpolation: '1',
        lastTick: 1200,
        scriptKeys: 5,
        transformKeys: 9
      },
      ok: true
    });
    expect(result).toMatchObject({ ok: true });
    expect(
      result instanceof AssetParseError ? '' : result.fields.scripts
    ).toStartWith('0:$ThisActor.playThread(0, "ambient");');
  });
});
