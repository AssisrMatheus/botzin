// spec: docs/specs/ui/design-system.md#fonts
// Both apps declare every family the typography roles name, from a file `@botzin/fonts` holds, and the same faces.
import { GAME_FONTS } from '@botzin/design-system/fonts';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const HERE = import.meta.dir;
const GAME = readFileSync(join(HERE, 'fonts.css'), 'utf8');
const STORYBOOK = readFileSync(
  join(HERE, '..', '..', '..', 'storybook', 'src', 'styles', 'fonts.css'),
  'utf8'
);

/**
 * The faces a stylesheet declares: each family and its file.
 * @param css the stylesheet
 * @returns family and URL pairs
 */
const faces = (css: string) =>
  [...css.matchAll(/font-family: '([^']+)';[^}]*src: url\('([^']+)'\)/gu)].map(
    (match) => [match[1], match[2]] as const
  );

describe('fonts', () => {
  test('every family of the design system, and its alternative, is declared from a file that exists', () => {
    const declared = new Map(faces(GAME));
    for (const font of Object.values(GAME_FONTS)) {
      const pairs = [
        [font.family, font.original],
        [font.alternative?.family, font.alternative?.file]
      ] as const;
      for (const [family, file] of pairs) {
        if (family === undefined || file === undefined) continue;
        const url = declared.get(family) ?? '';
        expect(url.endsWith(file.replace('@botzin/fonts/', '')), family).toBe(
          true
        );
        expect(existsSync(join(HERE, url)), family).toBe(true);
      }
    }
  });

  test('the game and Storybook declare the same faces', () => {
    expect(faces(STORYBOOK)).toEqual(faces(GAME));
  });
});
