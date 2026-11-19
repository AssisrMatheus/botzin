// spec: docs/specs/ui/design-system.md#icon-atlases
// The atlas specs and the icon style: unique names, sane crops, key-out colours that are the metal the icon sat on,
// and the CSS that places one icon in layer units. Also checks that every font file the tokens name exists.

import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { AtlasManifest } from './atlases.ts';

import {
  atlasIconStyle,
  atlasMemberNames,
  GAME_ATLASES,
  weaponIconName
} from './atlases.ts';
import { GAME_FONTS } from './fonts.ts';
import { tierDeclarations } from './tokens/read.ts';

describe('atlas specs', () => {
  test('member names are unique within each atlas', () => {
    for (const atlas of ['general', 'weapons'] as const) {
      const names = atlasMemberNames(atlas);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  test('every crop has a positive size', () => {
    const rects = [
      ...GAME_ATLASES.general.members.map((member) => member.rect),
      ...Object.values(GAME_ATLASES.weapons.pattern).map(
        (pattern) => pattern.rect
      )
    ];
    for (const [x, y, width, height] of rects) {
      expect(x >= 0 && y >= 0 && width > 0 && height > 0).toBe(true);
    }
  });

  test('a key-out colour is the metal the icon sat on (a steel primitive)', () => {
    const steel = new Set(
      tierDeclarations('primitive')
        .filter(({ name }) => name.startsWith('--game-primitive-color-steel-'))
        .map(({ value }) => value.toLowerCase())
    );
    for (const member of GAME_ATLASES.general.members) {
      if (member.keyOut !== null)
        expect(steel.has(member.keyOut.toLowerCase())).toBe(true);
    }
  });

  test('weapon icons are named <item>-<state> in lower case', () => {
    expect(weaponIconName('SingleCannon', 'mounted')).toBe(
      'singlecannon-mounted'
    );
    expect(atlasMemberNames('weapons')).toContain('grenadelauncher-crosshair');
  });
});

describe('atlasIconStyle', () => {
  const manifest: AtlasManifest = {
    cells: { lag: [16, 0, 32, 32], stopwatch: [0, 0, 15, 17] },
    size: [48, 32]
  };

  test('places the cell in layer units on a real element', () => {
    expect(atlasIconStyle(manifest, '/atlas/general.webp', 'lag')).toEqual({
      'background-image': 'url("/atlas/general.webp")',
      'background-position':
        'calc(-16 * var(--game-space-unit)) calc(0 * var(--game-space-unit))',
      'background-repeat': 'no-repeat',
      'background-size':
        'calc(48 * var(--game-space-unit)) calc(32 * var(--game-space-unit))',
      height: 'calc(32 * var(--game-space-unit))',
      'image-rendering': 'var(--game-rendering-icon)',
      width: 'calc(32 * var(--game-space-unit))'
    });
  });

  test('an unknown icon gives undefined', () => {
    expect(
      atlasIconStyle(manifest, '/atlas/general.webp', 'missing')
    ).toBeUndefined();
  });
});

describe('fonts', () => {
  test('every font file the map names exists in @botzin/fonts', () => {
    const root = join(import.meta.dir, '..', '..', 'fonts');
    for (const font of Object.values(GAME_FONTS)) {
      const files = [font.original, font.alternative?.file].filter(
        (file) => file !== undefined
      );
      for (const file of files)
        expect(existsSync(join(root, file.replace('@botzin/fonts/', '')))).toBe(
          true
        );
    }
  });

  test('every font primitive has a map entry naming the same family first', () => {
    for (const { name, value } of tierDeclarations('primitive')) {
      const key = /^--game-primitive-font-([a-z0-9-]+)$/.exec(name)?.[1];
      if (key === undefined || /^(size|weight|style)-/.test(key)) continue;
      const font = (
        GAME_FONTS as Record<string, undefined | { family: string }>
      )[key];
      expect(font).toBeDefined();
      expect(value.startsWith(`'${font?.family ?? ''}'`)).toBe(true);
    }
  });
});
