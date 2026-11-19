// spec: docs/specs/ui/design-system.md#designmd
// DESIGN.md mirrors the CSS tokens: every colour in its front matter equals the resolved semantic colour of the same
// name (the four conventional names map to the tokens below), and every typography level equals the role's family,
// size and weight.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { allTokens, resolve } from './tokens/read.ts';

/** DESIGN.md's conventional colour names and the semantic token each mirrors. */
const CONVENTIONAL: Readonly<Record<string, string>> = {
  primary: '--game-color-display-face',
  secondary: '--game-color-metal',
  tertiary: '--game-color-fg-accent'
};

const text = readFileSync(join(import.meta.dir, '..', 'DESIGN.md'), 'utf8');
const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
const design = Bun.YAML.parse(frontMatter) as {
  colors: Record<string, string>;
  typography: Record<
    string,
    { fontFamily: string; fontSize: string; fontWeight: number }
  >;
};
const tokens = allTokens();

/** The resolved literal value of a token, with whitespace normalised. */
const value = (name: string): string => {
  const result = resolve(name, tokens);
  return result.ok
    ? result.value
        .replaceAll(/\s+/g, ' ')
        .replaceAll('( ', '(')
        .replaceAll(' )', ')')
    : result.reason;
};

describe('DESIGN.md', () => {
  test('has front matter with colours and typography', () => {
    expect(Object.keys(design.colors).length).toBeGreaterThan(10);
    expect(Object.keys(design.typography).length).toBeGreaterThan(10);
  });

  test('every colour equals its semantic token', () => {
    for (const [name, colour] of Object.entries(design.colors)) {
      const token = CONVENTIONAL[name] ?? `--game-color-${name}`;
      expect({ name, value: value(token) }).toEqual({ name, value: colour });
    }
  });

  test('every typography level equals its role', () => {
    for (const [role, level] of Object.entries(design.typography)) {
      expect({
        family: value(`--game-typo-${role}-family`).startsWith(
          `'${level.fontFamily}'`
        ),
        role
      }).toEqual({
        family: true,
        role
      });
      expect({ role, size: value(`--game-typo-${role}-size`) }).toEqual({
        role,
        size: level.fontSize
      });
      expect({ role, weight: value(`--game-typo-${role}-weight`) }).toEqual({
        role,
        weight: String(level.fontWeight)
      });
    }
  });
});
