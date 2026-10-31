import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseConstructors } from './constructors.ts';
import { planConversions } from './convert.ts';

const SCRIPT = `datablock TSShapeConstructor(Demo) {
  baseShape = "./player.dts";
  sequence0 = "./player_look.dsq look";
  sequence1 = "./player_sideL.dsq strafeL";
  sequence2 = "./player_plain.dsq";
};
datablock Other(Skipped) {
  sequence9 = "./nope.dsq nope";
};
`;

describe('TSShapeConstructor reader', () => {
  const [demo, ...rest] = parseConstructors(
    SCRIPT,
    'base/data/shapes/player/bot01/player.cs'
  );

  test('reads only TSShapeConstructor blocks', () => {
    expect(rest).toHaveLength(0);
    expect(demo?.name).toBe('Demo');
  });

  test('resolves the base shape and each DSQ below the asset root, lowercase', () => {
    expect(demo?.baseShape).toBe('data/shapes/player/bot01/player.dts');
    expect(demo?.sequences.map((sequence) => sequence.resolved)).toEqual([
      'data/shapes/player/bot01/player_look.dsq',
      'data/shapes/player/bot01/player_sidel.dsq',
      'data/shapes/player/bot01/player_plain.dsq'
    ]);
  });

  test('keeps the name and line, and leaves an unnamed sequence unnamed', () => {
    expect(demo?.sequences.map((sequence) => sequence.name)).toEqual([
      'look',
      'strafeL',
      undefined
    ]);
    expect(demo?.sequences.map((sequence) => sequence.line)).toEqual([3, 4, 5]);
  });

  test('a plan hands the names of the DSQs beside the shape to the converter', () => {
    const root = mkdtempSync(join(tmpdir(), 'dts-to-gltf-'));
    const directory = join(root, 'data/shapes/player/bot01');

    try {
      mkdirSync(directory, { recursive: true });

      for (const name of [
        'player.dts',
        'player_look.dsq',
        'player_sidel.dsq'
      ]) {
        writeFileSync(join(directory, name), '');
      }

      const plans = planConversions(
        root,
        join(root, 'out'),
        new Map(demo ? [[demo.baseShape, demo]] : [])
      );

      expect(plans).toHaveLength(1);
      expect([...(plans[0]?.sequenceNames ?? [])].toSorted()).toEqual([
        ['player_look.dsq', 'look'],
        ['player_sidel.dsq', 'strafeL']
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
