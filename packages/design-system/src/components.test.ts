// spec: docs/specs/ui/design-system.md#components
// The component map and its reference manifest: the T-403 list exactly, boxes inside the frame, parts and labels
// inside their component, 1:1 crops that line up with the box, masks inside the box, recipes and colours that name
// existing synthetic tokens, typography roles that exist, and icons the atlases hold.

import { describe, expect, test } from 'bun:test';

import type { Rect } from './atlases.ts';
import type { ComponentSpec } from './components.ts';

import { atlasMemberNames } from './atlases.ts';
import { GAME_COMPONENTS, MISSING_REFERENCES } from './components.ts';
import { references, tierDeclarations } from './tokens/read.ts';

const T403 = [
  'Score',
  'TeamBalance',
  'MOTDArea',
  'RoundTimer',
  'GameLeaderboard',
  'ChatWindow',
  'ChatInput',
  'AimDirection',
  'PowerBar',
  'Inventory',
  'InventorySlot'
];

const entries = Object.entries(GAME_COMPONENTS) as [string, ComponentSpec][];
const synthetic = new Set(
  tierDeclarations('synthetic').map(({ name }) => name)
);
const roles = new Set(
  tierDeclarations('semantic').flatMap(
    ({ name }) => /^--game-typo-(.+)-family$/.exec(name)?.[1] ?? []
  )
);

/** Whether rect `a` lies inside rect `b`. */
const inside = ([x, y, w, h]: Rect, [bx, by, bw, bh]: Rect): boolean =>
  x >= bx && y >= by && x + w <= bx + bw && y + h <= by + bh;

describe('the component map', () => {
  test('covers the T-403 HUD list exactly', () => {
    expect(Object.keys(GAME_COMPONENTS).toSorted()).toEqual(T403.toSorted());
  });

  test('every box lies inside the 800x600 frame', () => {
    for (const [name, spec] of entries)
      expect({ name, ok: inside(spec.box, [0, 0, 800, 600]) }).toEqual({
        name,
        ok: true
      });
  });

  test('parts, labels and icons lie inside their component', () => {
    for (const [name, spec] of entries) {
      for (const item of [...spec.parts, ...spec.labels, ...spec.icons]) {
        expect({
          item: item.name,
          name,
          ok: inside(item.rect, spec.box)
        }).toEqual({ item: item.name, name, ok: true });
      }
    }
  });

  test('recipes, colours and shadows name synthetic tokens only', () => {
    for (const [name, spec] of entries) {
      const values = [
        ...spec.parts.flatMap((part) => Object.values(part.recipe)),
        ...spec.labels.flatMap((label) => [
          `var(${label.color})`,
          `var(${label.shadow})`
        ]),
        ...spec.values.map((value) => `var(${value.color})`)
      ];
      for (const value of values) {
        for (const reference of references(value)) {
          const ok =
            synthetic.has(reference.name) ||
            reference.name === '--game-text-shadow-none';
          expect({ name, ok, reference: reference.name }).toEqual({
            name,
            ok: true,
            reference: reference.name
          });
        }
      }
    }
  });

  test('every label and value uses a typography role that exists', () => {
    for (const [, spec] of entries) {
      for (const item of [...spec.labels, ...spec.values])
        expect(roles.has(item.role)).toBe(true);
    }
  });

  test('every icon is a member of its atlas', () => {
    const general = new Set(atlasMemberNames('general'));
    const weapons = new Set(atlasMemberNames('weapons'));
    for (const [, spec] of entries) {
      for (const icon of spec.icons) {
        if (icon.atlas === 'general') expect(general.has(icon.name)).toBe(true);
        else
          expect(
            weapons.has('singlecannon-idle') &&
              weapons.has('singlecannon-mounted')
          ).toBe(true);
      }
    }
  });
});

describe('the reference manifest', () => {
  const BOTTOM_Y = 529;

  test('every component has at least one reference, ids are unique', () => {
    const ids = entries.flatMap(([, spec]) =>
      spec.references.map((reference) => reference.id)
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const [name, spec] of entries)
      expect({ n: spec.references.length > 0, name }).toEqual({
        n: true,
        name
      });
  });

  test('crops of the HUD bitmaps and of the native frame line up 1:1 with the component box', () => {
    for (const [name, spec] of entries) {
      for (const reference of spec.references) {
        const { path, rect, scale } = reference.source;
        const offset = path.endsWith('/hud/bottom.png') ? BOTTOM_Y : 0;
        const native =
          path.endsWith('a800-turn.png') ||
          path.startsWith('work/t-417/frames/');
        const framed =
          path.endsWith('/hud/top.png') ||
          path.endsWith('/hud/bottom.png') ||
          native;
        if (!framed) continue;
        expect(scale).toBe(1);
        const inFrame: Rect = [rect[0], rect[1] + offset, rect[2], rect[3]];
        // A native frame shows the whole component; a HUD bitmap may show only the part it draws (Inventory's bar).
        // A slot's frame crop may be any slot of the tray as the original draws it (T-422): slot 1 one unit right of
        // the box (`%x = 1`, playGui.cs:58, decompiled; drawn at 456 in a800-turn.png), every later slot one pitch
        // (34 units) or more to the right of the box (slot 2 at 489 in turn-running-mounted-slot.png).
        if (name === 'InventorySlot' && native) {
          const offset = inFrame[0] - spec.box[0];
          expect({
            id: reference.id,
            ok: offset === 1 || (offset >= 34 && offset % 34 === 0)
          }).toEqual({
            id: reference.id,
            ok: true
          });
          expect(inFrame.slice(1)).toEqual(spec.box.slice(1));
        } else if (native) {
          expect({ id: reference.id, rect: inFrame }).toEqual({
            id: reference.id,
            rect: [...spec.box]
          });
        } else {
          expect({
            id: reference.id,
            name,
            ok: inside(inFrame, spec.box)
          }).toEqual({ id: reference.id, name, ok: true });
        }
      }
    }
  });

  // T-422: a value's glyph font is a cached font stem the dev route serves (`<fontType>_<fontSize>`).
  test('glyph fonts name a cached font by its profile', () => {
    for (const [name, spec] of entries) {
      for (const value of spec.values) {
        if (value.glyphs === undefined) continue;
        expect({
          name,
          ok: /^[A-Za-z0-9-]+(?:_[A-Za-z]+)*_\d+$/.test(value.glyphs),
          value: value.name
        }).toEqual({
          name,
          ok: true,
          value: value.name
        });
        expect(value.control).toContain(
          value.glyphs.replace(/_(\d+)$/, ' $1').replaceAll('_', ' ')
        );
      }
    }
  });

  test('masks lie inside the component box and say why', () => {
    for (const [, spec] of entries) {
      for (const reference of spec.references) {
        for (const mask of reference.masks) {
          expect(inside(mask.rect, spec.box)).toBe(true);
          expect(mask.reason.length).toBeGreaterThan(0);
        }
      }
    }
  });

  // T-422: the one row GameLeaderboard's top border draws over the Score bar, and nothing more.
  test("Score's only mask is the row its box shares with GameLeaderboard's", () => {
    const [left, top, width, height] = GAME_COMPONENTS.Score.box;
    const [boardLeft, boardTop, boardWidth] =
      GAME_COMPONENTS.GameLeaderboard.box;
    const shared: Rect = [
      Math.max(left, boardLeft),
      boardTop,
      Math.min(left + width, boardLeft + boardWidth) -
        Math.max(left, boardLeft),
      top + height - boardTop
    ];

    expect(shared).toEqual([0, 39, 160, 1]);
    const score: ComponentSpec = GAME_COMPONENTS.Score;
    const masks: (readonly Rect[] | string)[][] = score.references.map(
      (reference) => [reference.id, reference.masks.map((mask) => mask.rect)]
    );

    expect(masks).toEqual([
      ['score-bitmap', []],
      ['score-frame', [shared]],
      ['score-dressed', [shared]],
      ['score-frame-pt-br', [shared]]
    ]);
  });

  test('every missing reference names a component of the map', () => {
    for (const missing of MISSING_REFERENCES)
      expect(T403).toContain(missing.component);
  });
});
