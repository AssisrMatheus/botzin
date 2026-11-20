// spec: docs/specs/ui/design-system.md#bar-editions
// ADR 0044: a bar edition only points semantic tokens at other semantic tokens, so every measured value stays in the
// tiers (and their tests); the PT-BR edition covers each edge the English bars leave clear.
import { describe, expect, test } from 'bun:test';

import {
  declarations,
  readSource,
  references,
  tierDeclarations
} from './read.ts';

const edition = declarations(readSource('tokens/editions.css'));
const semantic = new Set(tierDeclarations('semantic').map(({ name }) => name));

describe('the PT-BR bar edition', () => {
  test('redeclares semantic tokens only, each pointing at semantic tokens only', () => {
    expect(edition.length).toBeGreaterThan(0);
    for (const { name, value } of edition) {
      expect({ name, semantic: semantic.has(name) }).toEqual({
        name,
        semantic: true
      });
      const refs = references(value);
      expect(refs.length).toBe(1);
      for (const reference of refs)
        expect({ name, ok: semantic.has(reference.name) }).toEqual({
          name,
          ok: true
        });
    }
  });

  test('every clear edge of the English bars has a PT-BR value', () => {
    const clear = tierDeclarations('semantic')
      .filter(({ value }) => value === 'var(--game-primitive-color-clear)')
      .map(({ name }) => name);
    expect(clear.length).toBe(9);
    const covered = new Set(edition.map(({ name }) => name));
    for (const name of clear)
      expect({ covered: covered.has(name), name }).toEqual({
        covered: true,
        name
      });
  });

  test('applies under the Portuguese page language', () => {
    expect(readSource('tokens/editions.css')).toContain(':lang(pt-BR)');
    expect(readSource('index.css')).toContain(
      "@import './tokens/editions.css';"
    );
  });
});
