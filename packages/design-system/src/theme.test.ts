// spec: docs/specs/ui/design-system.md#the-tailwind-bridge
// The bridge compiles under Tailwind v4 and its utilities read the tiers at use time; every semantic colour and every
// typography role is bridged; the bridge never reads a primitive; the owner's easing table is there verbatim.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { compile } from 'tailwindcss';

import {
  declarations,
  readSource,
  references,
  tierDeclarations
} from './tokens/read.ts';

const require = createRequire(import.meta.url);
const TAILWIND = dirname(require.resolve('tailwindcss/package.json'));
const SRC = import.meta.dir;

/** Resolves `@import` for the Tailwind compiler: `tailwindcss` from its package, the rest from disk. */
const loadStylesheet = async (
  id: string,
  base: string
): Promise<{ base: string; content: string; path: string }> => {
  const path =
    id === 'tailwindcss' ? join(TAILWIND, 'index.css') : resolvePath(base, id);
  return Promise.resolve({
    base: dirname(path),
    content: readFileSync(path, 'utf8'),
    path
  });
};

/** Compiles the package's stylesheets with Tailwind and builds the given candidate classes. */
const build = async (candidates: string[]): Promise<string> => {
  const css = `@import 'tailwindcss';\n@import './index.css';\n@import './theme.css';`;
  const compiler = await compile(css, { base: SRC, loadStylesheet });
  return compiler.build(candidates);
};

const theme = readSource('theme.css');
const bridge = declarations(theme);

describe('the Tailwind bridge', () => {
  test('utilities read the semantic and synthetic tokens at use time', async () => {
    const out = await build([
      'bg-game-display-face',
      'text-game-score-team-1-fg',
      'font-game-hud-clock',
      'typo-hud-label',
      'shadow-game-display',
      'rounded-game-panel',
      'ease-pui-out-quad',
      'ease-game-linear'
    ]);
    expect(out).toContain('background-color: var(--game-color-display-face)');
    expect(out).toContain('color: var(--game-score-team-1-fg)');
    expect(out).toContain('font-family: var(--game-typo-hud-clock-family)');
    expect(out).toContain('font-size: var(--game-typo-hud-label-size)');
    expect(out).toContain('var(--game-shadow-display)');
    expect(out).toContain('border-radius: var(--game-radius-panel)');
    expect(out).toContain('cubic-bezier(0.25, 0.46, 0.45, 0.94)');
    expect(out).toContain('var(--game-ease-linear)');
  });

  test('the tiers land in their own cascade layers', async () => {
    const out = (await build([])).replaceAll(/\s+/g, ' ');
    expect(out).toContain(
      '@layer game.primitive, game.semantic, game.synthetic'
    );
    expect(out).toMatch(
      /--game-color-team-1: var\(\s*--game-override-color-team-1,\s*var\(--game-primitive-color-red-2\)/
    );
  });

  test('the preset and theme variants and the authored-pixel grid', async () => {
    const out = await build([
      'game-preset-classic:hidden',
      'game-theme-original:block',
      'game-grid'
    ]);
    expect(out).toContain("[data-game-preset='classic']");
    expect(out).toContain("[data-game-theme='original']");
    expect(out).toContain('--spacing: var(--game-space-unit)');
  });

  test('every semantic colour and every typography role is bridged', () => {
    const bridged = new Set(bridge.map(({ name }) => name));
    for (const { name } of tierDeclarations('semantic')) {
      const colour = /^--game-color-(.+)$/.exec(name);
      if (colour !== null)
        expect(bridged.has(`--color-game-${colour[1] ?? ''}`)).toBe(true);
      const role = /^--game-typo-(.+)-family$/.exec(name);
      if (role !== null) {
        expect(bridged.has(`--font-game-${role[1] ?? ''}`)).toBe(true);
        expect(theme).toContain(`@utility typo-${role[1] ?? ''} {`);
      }
    }
  });

  test('the bridge never reads a primitive', () => {
    for (const { value } of bridge) {
      for (const reference of references(value))
        expect(reference.name.startsWith('--game-primitive-')).toBe(false);
    }
  });

  test("the owner's easing table is present verbatim (T-403)", () => {
    const eases = bridge.filter(({ name }) => name.startsWith('--ease-pui-'));
    expect(eases).toHaveLength(18);
    expect(eases).toContainEqual({
      name: '--ease-pui-in-out-expo',
      value: 'cubic-bezier(1, 0, 0, 1)'
    });
    expect(eases).toContainEqual({
      name: '--ease-pui-in-quad',
      value: 'cubic-bezier(0.55, 0.085, 0.68, 0.53)'
    });
  });
});
