import { NodeIO } from '@gltf-transform/core';
import {
  EXTTextureAVIF,
  EXTTextureWebP,
  KHRMaterialsUnlit
} from '@gltf-transform/extensions';
import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { loadConstructors, parseConstructors } from './constructors.ts';
import { convertShape, planConversions } from './convert.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const ORIGINALS_ASSETS = join(REPO_ROOT, 'originals', 'game', 'base');
const ORIGINALS_SCRIPTS = join(REPO_ROOT, 'originals', 'scripts', 'decompiled');
const BOT07_DTS = join(
  ORIGINALS_ASSETS,
  'data',
  'shapes',
  'player',
  'bot07',
  'player.dts'
);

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
      expect(plans[0]?.constructorOrder).toEqual([
        'player_look.dsq',
        'player_sidel.dsq',
        'player_plain.dsq'
      ]);
      expect([...(plans[0]?.sequenceNames ?? [])].toSorted()).toEqual([
        ['player_look.dsq', 'look'],
        ['player_sidel.dsq', 'strafeL']
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test.skipIf(!existsSync(BOT07_DTS) || !existsSync(ORIGINALS_SCRIPTS))(
    'emits Bot07 constructor sequences first so player_headside.dsq cannot shadow root',
    async () => {
      const constructors = loadConstructors(ORIGINALS_SCRIPTS);
      const plan = planConversions(
        ORIGINALS_ASSETS,
        join(REPO_ROOT, 'work', 'converted'),
        constructors
      ).find((entry) => entry.dtsPath === BOT07_DTS);

      expect(plan).toBeDefined();
      if (plan === undefined) return;

      const converted = await convertShape(
        plan.dtsPath,
        plan.dsqPaths,
        'webp',
        plan.sequenceNames,
        plan.constructorOrder
      );

      expect(converted).not.toBeInstanceOf(Error);
      if (converted instanceof Error) return;

      const io = new NodeIO().registerExtensions([
        EXTTextureAVIF,
        EXTTextureWebP,
        KHRMaterialsUnlit
      ]);
      const document = await io.readBinary(converted.bytes);
      const animations = document.getRoot().listAnimations();
      const expected = [
        'root',
        'look',
        'run',
        'back',
        'strafeL',
        'strafeR',
        'fall',
        'land',
        'jump',
        'standjump',
        'shotrifleroot',
        'shotriflelook',
        'shotbackpackroot',
        'shotbackpacklook',
        'shotpistolroot',
        'shotpistollook',
        'shotlauncherroot',
        'shotlauncherlook',
        'gr01',
        'gr02',
        'gr03',
        'gr04',
        'gr05',
        'gr06',
        'gr07',
        'gr08',
        'impact'
      ];

      expect(
        animations.slice(0, expected.length).map((a) => a.getName())
      ).toEqual(expected);

      for (const animation of animations.slice(0, expected.length)) {
        const dts = (
          animation.getExtras() as {
            dts?: { declared?: boolean; duration?: number };
          }
        ).dts;

        expect(dts?.declared).toBe(true);
        expect(dts?.duration).toBeGreaterThan(0);
        expect(animation.listChannels().length).toBeGreaterThan(0);
      }

      const rootExtras = (
        animations[0]?.getExtras() as {
          dts?: { cyclic?: boolean; duration?: number; origin?: string };
        }
      ).dts;

      expect(rootExtras?.origin).toBe('player_root.dsq');
      expect(rootExtras?.cyclic).toBe(true);
      expect(rootExtras?.duration).toBeCloseTo(10.033, 2);

      // Unreferenced disk DSQs remain in the GLB after constructor sequences for verify coverage.
      const headside = animations.find(
        (animation) =>
          (animation.getExtras() as { dts?: { origin?: string } }).dts
            ?.origin === 'player_headside.dsq'
      );
      const headsideExtras = (
        headside?.getExtras() as {
          dts?: { declared?: boolean };
        }
      ).dts;

      expect(headside).toBeDefined();
      if (headside === undefined) return;
      expect(animations.indexOf(headside)).toBeGreaterThanOrEqual(
        expected.length
      );
      expect(headsideExtras?.declared).toBeUndefined();
    }
  );
});
