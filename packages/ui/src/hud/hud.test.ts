// spec: docs/specs/ui/hud.md#geometry
// spec: docs/specs/ui/components.md#tokens
// The HUD elements as a set: the eleven of T-403, each its own entry (tree-shakeable), every rectangle they look up
// present in the design system's map, and every token they name (recipes and markup) declared and never a primitive.
import { GAME_COMPONENTS } from '@botzin/design-system/components';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SEMANTIC_CSS, SYNTHETIC_CSS } from '../lib/theme-source.ts';

/** The HUD folder of each element, by component name (T-403's list, left to right and top to bottom). */
const ELEMENTS = {
  AimDirection: 'aim-direction',
  ChatInput: 'chat-input',
  ChatWindow: 'chat-window',
  GameLeaderboard: 'game-leaderboard',
  Inventory: 'inventory',
  InventorySlot: 'inventory-slot',
  MOTDArea: 'motd-area',
  PowerBar: 'power-bar',
  RoundTimer: 'round-timer',
  Score: 'score',
  TeamBalance: 'team-balance'
} as const;

/** The package manifest's entries. */
const EXPORTS = (
  JSON.parse(
    readFileSync(join(import.meta.dir, '..', '..', 'package.json'), 'utf8')
  ) as { readonly exports: Readonly<Record<string, unknown>> }
).exports;

/**
 * An element's source.
 * @param name the component's name
 * @returns the text of its `.tsx`
 */
const sourceOf = (name: keyof typeof ELEMENTS): string =>
  readFileSync(join(import.meta.dir, ELEMENTS[name], `${name}.tsx`), 'utf8');

describe('HUD elements', () => {
  test("the eleven of T-403 are the design system's components, each with its own entry", () => {
    expect(Object.keys(ELEMENTS).sort()).toEqual(
      Object.keys(GAME_COMPONENTS).sort()
    );
    for (const folder of Object.values(ELEMENTS))
      expect(EXPORTS[`./hud/${folder}`], folder).toBeDefined();
  });

  test('every part, label, value and icon an element places exists in its map', () => {
    for (const name of Object.keys(ELEMENTS) as (keyof typeof ELEMENTS)[]) {
      const spec = GAME_COMPONENTS[name];
      const source = sourceOf(name);
      const lists = {
        icon: spec.icons as readonly { readonly name: string }[],
        label: spec.labels as readonly { readonly name: string }[],
        part: spec.parts as readonly { readonly name: string }[],
        value: spec.values as readonly { readonly name: string }[]
      };
      for (const match of source.matchAll(
        /GEOMETRY\.(icon|label|part|value)\('([\w-]+)'\)/gu
      )) {
        const kind = match[1] as keyof typeof lists;
        const entry = match[2] ?? '';
        expect(
          lists[kind].some((item) => item.name === entry),
          `${name} ${kind} ${entry}`
        ).toBe(true);
      }
    }
  });

  test('every token an element names is declared, and none is a primitive', () => {
    const declared = new Set(
      [SEMANTIC_CSS, SYNTHETIC_CSS].flatMap((css) =>
        [...css.matchAll(/^\s*(--game-[a-z0-9-]+):/gmu)].map(
          (match) => match[1] ?? ''
        )
      )
    );
    for (const name of Object.keys(ELEMENTS) as (keyof typeof ELEMENTS)[]) {
      for (const match of sourceOf(name).matchAll(/--game-[a-z0-9-]+/gu)) {
        const token = match[0];
        expect(token.startsWith('--game-primitive-'), `${name} ${token}`).toBe(
          false
        );
        expect(declared.has(token), `${name} ${token}`).toBe(true);
      }
    }
  });
});
