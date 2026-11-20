// spec: docs/specs/ui/hud.md#parity-snapshots
// The HUD parity plan names real stories and real references, and every component has at least one comparison.
import { GAME_COMPONENTS } from '@botzin/design-system/components';
import {
  INVENTORY_SLOT_PITCH,
  INVENTORY_SLOTS
} from '@botzin/ui/hud/inventory';
import { describe, expect, test } from 'bun:test';

import { HUD_PARITY, parityArgs, parityMasks, TRAY } from './hud-parity.ts';

/** The stories module of each component, by component name. */
const STORY_FILES: Readonly<Record<string, string>> = {
  AimDirection: 'aim-direction/AimDirection',
  ChatInput: 'chat-input/ChatInput',
  ChatWindow: 'chat-window/ChatWindow',
  GameLeaderboard: 'game-leaderboard/GameLeaderboard',
  Inventory: 'inventory/Inventory',
  InventorySlot: 'inventory-slot/InventorySlot',
  MOTDArea: 'motd-area/MOTDArea',
  PowerBar: 'power-bar/PowerBar',
  RoundTimer: 'round-timer/RoundTimer',
  Score: 'score/Score',
  TeamBalance: 'team-balance/TeamBalance'
};

/**
 * Storybook's sanitising of an id part: lower case, every run of other characters one dash.
 * @param text the part
 * @returns the sanitised part
 */
const sanitize = (text: string) =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-|-$/gu, '');

/**
 * Storybook's id of a story: the sanitised title, then the export name split into words (`storyNameFromExport`) and
 * sanitised.
 * @param title the meta's title
 * @param exportName the story's export
 * @returns the id
 */
const storyId = (title: string, exportName: string) =>
  `${sanitize(title)}--${sanitize(exportName.replaceAll(/([a-z0-9])([A-Z])/gu, '$1 $2'))}`;

describe('HUD parity plan', () => {
  test('every component of the map has a comparison, each against a reference of its manifest', () => {
    const covered: readonly string[] = [
      ...new Set(HUD_PARITY.map((entry) => entry.component))
    ].sort();
    expect(covered).toEqual(Object.keys(GAME_COMPONENTS).sort());
    for (const entry of HUD_PARITY) {
      const ids: readonly string[] = GAME_COMPONENTS[
        entry.component
      ].references.map(({ id }) => id);
      expect(ids, entry.story).toContain(entry.reference);
    }
  });

  test('every story id is a story of the mirrored story file', async () => {
    for (const entry of HUD_PARITY) {
      const file = STORY_FILES[entry.component] ?? '';
      const stories = (await import(
        `../stories/ui/hud/${file}.stories.tsx`
      )) as Record<string, unknown> & {
        readonly default?: { readonly title?: string };
      };
      const ids = Object.keys(stories)
        .filter((name) => name !== 'default')
        .map((name) => storyId(`HUD/${entry.component}`, name));
      expect(ids, entry.component).toContain(entry.story);
    }
  });

  test("masks are in the element's own units and cover its icons; the reference is a manifest crop", () => {
    const score = HUD_PARITY.find((entry) => entry.reference === 'score-frame');
    if (score === undefined) throw new Error('no score entry');
    // T-422 Q1: the Score crop's last row is GameLeaderboard's top border (the boxes overlap there), left out.
    expect(parityMasks(score)).toEqual([
      'world-0=0,39,160,1',
      'icon-0=72,16,14,14'
    ]);
    // T-422 Q2: the digits draw from the original's bitmap fonts, as in the game's development build.
    expect(parityArgs(score).at(-1)).toBe('--original-glyphs');
    expect(
      HUD_PARITY.filter((entry) => entry.glyphs === true).map(
        (entry) => entry.component
      )
    ).toEqual([
      'Score',
      'Score',
      'RoundTimer',
      'RoundTimer',
      'Score',
      'RoundTimer'
    ]);
    expect(parityArgs(score).slice(0, 3)).toEqual([
      'parity',
      'hud-score--match-start',
      '../../work/t-409/reference/Score/score-frame.png'
    ]);
    const chat = HUD_PARITY.find(
      (entry) => entry.reference === 'chat-window-dressed'
    );
    if (chat === undefined) throw new Error('no chat entry');
    // T-415: a scrim over the world compares on the reference as backdrop, not through a mask over the whole box.
    expect(parityMasks(chat)).toEqual([]);
    expect(parityArgs(chat).slice(-2)).toEqual([
      '--backdrop',
      '--game-chat-bg'
    ]);
  });

  // T-415: Inventory's bitmap covers the bar only (53 of 87 rows); the rows above it are left out, not compared.
  test('a reference that covers part of the box masks the rest', () => {
    const hidden = HUD_PARITY.find(
      (entry) => entry.reference === 'inventory-bitmap'
    );
    if (hidden === undefined) throw new Error('no inventory-bitmap entry');
    expect(parityMasks(hidden)).toContain('outside-0=0,0,352,34');
  });

  // T-425, ADR 0044: the PT-BR bottom bar is 70 rows, so its sections leave the frame's last row (599) uncovered, and
  // a Portuguese row masks the icons where the PT-BR bar puts them.
  test('Portuguese rows: the uncovered last row and the PT-BR icon places', () => {
    const aim = HUD_PARITY.find(
      (entry) => entry.reference === 'aim-frame-pt-br'
    );
    if (aim === undefined) throw new Error('no aim-frame-pt-br entry');
    expect(aim.locale).toBe('pt-BR');
    expect(aim.story).toBe('hud-aimdirection--match-start-pt-br');
    expect(parityMasks(aim)).toEqual([
      'outside-0=0,52,106,1',
      'icon-0=9,12,7,7',
      'icon-1=9,34,7,7'
    ]);
    const english = HUD_PARITY.filter((entry) => entry.locale === undefined);
    const portuguese = HUD_PARITY.filter((entry) => entry.locale === 'pt-BR');
    expect(english.length).toBe(25);
    expect(portuguese.length).toBe(10);
  });

  // T-415: the tray's slot pictures are placeholder art in stories, left out like every icon.
  test("the Inventory's comparisons leave out every slot's picture", () => {
    expect(TRAY).toEqual({
      pitch: INVENTORY_SLOT_PITCH,
      slots: INVENTORY_SLOTS
    });
    const mounted = HUD_PARITY.find(
      (entry) => entry.reference === 'inventory-mounted'
    );
    if (mounted === undefined) throw new Error('no inventory-mounted entry');
    const slots = parityMasks(mounted).filter((mask) =>
      mask.startsWith('slot-')
    );
    expect(slots).toHaveLength(INVENTORY_SLOTS);
    expect(slots[0]).toBe('slot-0-0=7,53,33,27');
  });
});
