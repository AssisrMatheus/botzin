// spec: docs/specs/ui/design-system.md#checks
// The three-tier rules: naming grammar, what each tier may refer to, resolution to primitives with no dangling or
// cyclic reference, no orphan primitive, the lightness order of each colour family, and the team-colour contract.

import { describe, expect, test } from 'bun:test';

import { allTokens, references, resolve, tierDeclarations } from './read.ts';

/** Categories a primitive may have (`--game-primitive-<category>-…`). */
const PRIMITIVE_CATEGORIES = [
  'color',
  'font',
  'font-size',
  'font-weight',
  'font-style',
  'leading',
  'tracking',
  'unit',
  'opacity',
  'scale',
  'radius',
  'rendering',
  'text-shadow',
  'duration',
  'ease',
  'layer'
] as const;

/** Categories a semantic token may have (`--game-<category>-…`). */
const SEMANTIC_CATEGORIES = [
  'color',
  'gradient',
  'pattern',
  'mask',
  'clip',
  'shadow',
  'text-shadow',
  'typo',
  'space',
  'size',
  'border-width',
  'radius',
  'rendering',
  'duration',
  'ease',
  'opacity',
  'scale',
  'z'
] as const;

/** Components a synthetic token may belong to (`--game-<component>-…`), the T-403 HUD list. */
const SYNTHETIC_COMPONENTS = [
  'score',
  'team-balance',
  'motd',
  'round-timer',
  'leaderboard',
  'chat',
  'chat-input',
  'aim',
  'power-bar',
  'inventory',
  'inventory-slot',
  'touch',
  'pad'
] as const;

const KEBAB = /^--game-[a-z0-9]+(-[a-z0-9]+)*$/;
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
const tokens = allTokens();
const primitives = tierDeclarations('primitive');
const semantic = tierDeclarations('semantic');
const synthetic = tierDeclarations('synthetic');

/** Whether a token name is `<prefix><category>` or `<prefix><category>-…` for one of the categories. */
const hasCategory = (
  name: string,
  prefix: string,
  categories: readonly string[]
): boolean =>
  categories.some(
    (category) =>
      name === `${prefix}${category}` ||
      name.startsWith(`${prefix}${category}-`)
  );

describe('naming grammar', () => {
  test('every token is lower-case kebab case under the `game` prefix', () => {
    for (const name of tokens.keys()) expect(name).toMatch(KEBAB);
  });

  test('no token is declared twice', () => {
    const names = [...primitives, ...semantic, ...synthetic].map(
      (token) => token.name
    );
    expect(new Set(names).size).toBe(names.length);
  });

  test('primitives are --game-primitive-<category>-<name>', () => {
    for (const { name } of primitives)
      expect(hasCategory(name, '--game-primitive-', PRIMITIVE_CATEGORIES)).toBe(
        true
      );
  });

  test('semantic tokens are --game-<category>-<role>, never under a component name', () => {
    for (const { name } of semantic) {
      expect(hasCategory(name, '--game-', SEMANTIC_CATEGORIES)).toBe(true);
      expect(name.startsWith('--game-primitive-')).toBe(false);
    }
  });

  test('synthetic tokens are --game-<component>-<property>', () => {
    for (const { name } of synthetic)
      expect(hasCategory(name, '--game-', SYNTHETIC_COMPONENTS)).toBe(true);
  });

  test('no component name is also a semantic category', () => {
    for (const component of SYNTHETIC_COMPONENTS) {
      expect(
        (SEMANTIC_CATEGORIES as readonly string[]).includes(component)
      ).toBe(false);
    }
  });
});

describe('tier references', () => {
  test('primitives are literals', () => {
    for (const { value } of primitives) expect(value).not.toContain('var(');
  });

  test('semantic tokens refer to primitives or semantic tokens, and hold no literal colour', () => {
    for (const { name, value } of semantic) {
      expect({ literal: LITERAL_COLOUR.test(value), name }).toEqual({
        literal: false,
        name
      });
      for (const reference of references(value)) {
        if (reference.name.startsWith('--game-override-')) {
          expect(reference.fallback).toBe(true);
          continue;
        }
        const tier = tokens.get(reference.name)?.tier;
        expect({ name, reference: reference.name, tier }).toEqual({
          name,
          reference: reference.name,
          tier: tier === 'semantic' ? 'semantic' : 'primitive'
        });
      }
    }
  });

  test('synthetic tokens refer to semantic or synthetic tokens only, never a primitive or a literal colour', () => {
    for (const { name, value } of synthetic) {
      expect({ literal: LITERAL_COLOUR.test(value), name }).toEqual({
        literal: false,
        name
      });
      const refs = references(value);
      expect(refs.length).toBeGreaterThan(0);
      for (const reference of refs) {
        const tier = tokens.get(reference.name)?.tier;
        expect({
          name,
          ok: tier === 'semantic' || tier === 'synthetic',
          reference: reference.name
        }).toEqual({
          name,
          ok: true,
          reference: reference.name
        });
      }
    }
  });
});

describe('resolution', () => {
  test('every semantic and synthetic token resolves to primitives with no dangling or cyclic reference', () => {
    for (const { name } of [...semantic, ...synthetic]) {
      const result = resolve(name, tokens);
      expect({
        name,
        ok: result.ok,
        reason: result.ok ? '' : result.reason
      }).toEqual({ name, ok: true, reason: '' });
      if (result.ok) {
        expect(result.value).not.toContain('var(');
        expect(result.primitives.length).toBeGreaterThan(0);
      }
    }
  });

  test('a cycle is reported, not followed', () => {
    const looped = new Map([
      [
        '--game-color-a',
        { name: '--game-color-a', value: 'var(--game-color-b)' }
      ],
      [
        '--game-color-b',
        { name: '--game-color-b', value: 'var(--game-color-a)' }
      ]
    ]);
    const result = resolve('--game-color-a', looped);
    expect(result.ok).toBe(false);
  });

  test('a dangling reference is reported', () => {
    const dangling = new Map([
      [
        '--game-color-a',
        { name: '--game-color-a', value: 'var(--game-color-missing)' }
      ]
    ]);
    expect(resolve('--game-color-a', dangling)).toEqual({
      ok: false,
      reason: 'dangling reference --game-color-missing'
    });
  });

  test('no primitive is an orphan: the semantic tier reads every one', () => {
    const read = new Set(
      semantic.flatMap(({ value }) =>
        references(value).map((reference) => reference.name)
      )
    );
    const orphans = primitives
      .map(({ name }) => name)
      .filter((name) => !read.has(name));
    expect(orphans).toEqual([]);
  });
});

/** Relative luminance of a `#rrggbb` colour (WCAG). */
const luminance = (hex: string): number => {
  /** One linearised sRGB channel. */
  const channel = (offset: number): number => {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};

describe('colour scales', () => {
  test('numbered colour steps run from lightest to darkest', () => {
    const families = new Map<string, { hex: string; step: number }[]>();
    for (const { name, value } of primitives) {
      const match = /^--game-primitive-color-([a-z-]+?)-(\d+)$/.exec(name);
      if (
        match === null ||
        !/^#[0-9a-f]{6}$/i.test(value) ||
        match[1] === 'shade'
      )
        continue;
      const list = families.get(match[1] ?? '') ?? [];
      list.push({ hex: value, step: Number(match[2]) });
      families.set(match[1] ?? '', list);
    }
    expect(families.size).toBeGreaterThan(3);
    for (const [family, steps] of families) {
      const sorted = steps.toSorted((a, b) => a.step - b.step);
      sorted.forEach((step, index) => {
        expect({ family, step: step.step }).toEqual({
          family,
          step: index + 1
        });
        const next = sorted[index + 1];
        if (next !== undefined)
          expect(luminance(step.hex)).toBeGreaterThanOrEqual(
            luminance(next.hex)
          );
      });
    }
  });
});

// spec: docs/specs/ui/design-system.md#shared-surfaces
test('cargo paint repeats six solid pixels and two clear pixels across four fixed colour bands', () => {
  expect(resolve('--game-pattern-cargo-track', tokens)).toMatchObject({
    ok: true,
    value:
      'repeating-linear-gradient( to right, #246eb5 0 calc(6 * 1px), #2a83d5 calc(6 * 1px) calc(8 * 1px) )'
  });
  expect(resolve('--game-mask-cargo-cells', tokens)).toMatchObject({
    ok: true,
    value:
      'repeating-linear-gradient( to right, #000000 0 calc(6 * 1px), transparent calc(6 * 1px) calc(8 * 1px) )'
  });
  expect(resolve('--game-gradient-cargo', tokens)).toMatchObject({
    ok: true,
    value:
      'linear-gradient( to right, #a2c150 0 25%, #e2c85e 25% 50%, #da834e 50% 75%, #dd1e1e 75% 100% )'
  });
});

describe('team colours', () => {
  test('team 1 defaults to the original red and team 2 to white', () => {
    expect(resolve('--game-color-team-1', tokens)).toMatchObject({
      ok: true,
      value: '#ff0000'
    });
    expect(resolve('--game-color-team-2', tokens)).toMatchObject({
      ok: true,
      value: '#ffffff'
    });
  });

  test('only the semantic team tokens read an override input', () => {
    const readers = [...semantic, ...synthetic]
      .filter(({ value }) => value.includes('--game-override-'))
      .map(({ name }) => name);
    expect(readers).toEqual(['--game-color-team-1', '--game-color-team-2']);
  });

  test('every component token that carries a team colour reads it from the semantic team token', () => {
    const teamTokens = synthetic.filter(
      ({ name }) => /team-[12]/.test(name) || name.endsWith('-fill')
    );
    for (const { name, value } of teamTokens.filter(({ name }) =>
      /team-[12]/.test(name)
    )) {
      expect({ name, ok: /var\(--game-color-team-[12]\)/.test(value) }).toEqual(
        { name, ok: true }
      );
    }
  });
});
