// spec: docs/specs/ui/storybook.md#visual-snapshots
// spec: docs/specs/ui/hud.md#parity-snapshots
// The HUD elements' parity plan (T-413): which story shows which state of the original, against which reference crop
// of the design system's manifest (`@botzin/design-system/components`, T-409, T-417), with which regions left out.
// The closing phase of T-403 runs it: one `parity <story-id> <reference.png> --mask ...` call per entry
// (`parityArgs`), on the real GPU, with the crops `work/t-409/crop-references.py` writes (padded to the box where a bitmap covers part of it, T-415). The masks are in the element's own units (its box's top-left
// is 0,0): the manifest's masks (the world behind a scrim), and every icon, since stories draw placeholder atlases,
// never the original's art.
import {
  type ComponentSpec,
  GAME_COMPONENTS,
  type GameComponentName
} from '@botzin/design-system/components';

/** One parity comparison. */
export type HudParity = {
  /**
   * The scrim's colour variable of a component whose scrim lets the world show (T-415): the reference goes under the
   * component and the scrim is cleared (`cli.ts parity --backdrop`), so the reference's own world and scrim are the
   * background and the port's text and frame are compared on them. Without it the world masks left only a one-unit
   * ring to compare.
   */
  readonly backdrop?: string;
  readonly component: GameComponentName;
  /**
   * The component draws digits from the original's bitmap fonts in development (T-422): the comparison runs with
   * `--original-glyphs`, so the story draws them as the game's dev server does.
   */
  readonly glyphs?: true;
  /**
   * The language the story renders in (ADR 0044): a Portuguese row poses a `...PtBr` story (its `locale` global) on a
   * PT-BR reference, and its icon masks sit where the PT-BR bars put the icons. Absent: English.
   */
  readonly locale?: 'pt-BR';
  /** The reference's id in the component's `references`. */
  readonly reference: string;
  /** The story's id (`hud-<component>--<story>`). */
  readonly story: string;
};

/** Every state a story poses against a reference of the original. */
export const HUD_PARITY: readonly HudParity[] = [
  {
    component: 'Score',
    glyphs: true,
    reference: 'score-frame',
    story: 'hud-score--match-start'
  },
  {
    component: 'Score',
    glyphs: true,
    reference: 'score-dressed',
    story: 'hud-score--totals'
  },
  {
    component: 'TeamBalance',
    reference: 'team-balance-frame',
    story: 'hud-teambalance--even'
  },
  {
    component: 'TeamBalance',
    reference: 'team-balance-dressed',
    story: 'hud-teambalance--uneven'
  },
  {
    component: 'MOTDArea',
    reference: 'motd-frame',
    story: 'hud-motdarea--empty'
  },
  {
    component: 'MOTDArea',
    reference: 'motd-dressed',
    story: 'hud-motdarea--broadcast'
  },
  {
    component: 'RoundTimer',
    glyphs: true,
    reference: 'round-timer-frame',
    story: 'hud-roundtimer--idle'
  },
  {
    component: 'RoundTimer',
    glyphs: true,
    reference: 'round-timer-dressed',
    story: 'hud-roundtimer--fifteen'
  },
  {
    backdrop: '--game-leaderboard-bg',
    component: 'GameLeaderboard',
    reference: 'leaderboard-frame',
    story: 'hud-gameleaderboard--alone'
  },
  {
    backdrop: '--game-leaderboard-bg',
    component: 'GameLeaderboard',
    reference: 'leaderboard-dressed',
    story: 'hud-gameleaderboard--full'
  },
  {
    backdrop: '--game-chat-bg',
    component: 'ChatWindow',
    reference: 'chat-window-frame',
    story: 'hud-chatwindow--match-start'
  },
  {
    backdrop: '--game-chat-bg',
    component: 'ChatWindow',
    reference: 'chat-window-dressed',
    story: 'hud-chatwindow--colour-codes'
  },
  {
    backdrop: '--game-chat-bg',
    component: 'ChatWindow',
    reference: 'chat-window-open',
    story: 'hud-chatwindow--colour-codes-high'
  },
  {
    component: 'ChatInput',
    reference: 'chat-input-frame',
    story: 'hud-chatinput--closed'
  },
  {
    component: 'ChatInput',
    reference: 'chat-input-open',
    story: 'hud-chatinput--open-all'
  },
  {
    component: 'AimDirection',
    reference: 'aim-frame',
    story: 'hud-aimdirection--match-start'
  },
  {
    component: 'AimDirection',
    reference: 'aim-bitmap',
    story: 'hud-aimdirection--blank'
  },
  {
    component: 'PowerBar',
    reference: 'power-bar-frame',
    story: 'hud-powerbar--empty'
  },
  {
    component: 'PowerBar',
    reference: 'power-bar-charging',
    story: 'hud-powerbar--half'
  },
  {
    component: 'PowerBar',
    reference: 'power-bar-full',
    story: 'hud-powerbar--full'
  },
  {
    component: 'Inventory',
    reference: 'inventory-frame',
    story: 'hud-inventory--match-start'
  },
  {
    component: 'Inventory',
    reference: 'inventory-mounted',
    story: 'hud-inventory--mounted'
  },
  {
    component: 'Inventory',
    reference: 'inventory-bitmap',
    story: 'hud-inventory--hidden'
  },
  {
    component: 'InventorySlot',
    reference: 'inventory-slot-frame',
    story: 'hud-inventoryslot--idle'
  },
  {
    component: 'InventorySlot',
    reference: 'inventory-slot-mounted-hud',
    story: 'hud-inventoryslot--mounted'
  },
  {
    component: 'Score',
    glyphs: true,
    locale: 'pt-BR',
    reference: 'score-frame-pt-br',
    story: 'hud-score--match-start-pt-br'
  },
  {
    component: 'TeamBalance',
    locale: 'pt-BR',
    reference: 'team-balance-frame-pt-br',
    story: 'hud-teambalance--even-pt-br'
  },
  {
    component: 'MOTDArea',
    locale: 'pt-BR',
    reference: 'motd-frame-pt-br',
    story: 'hud-motdarea--empty-pt-br'
  },
  {
    component: 'RoundTimer',
    glyphs: true,
    locale: 'pt-BR',
    reference: 'round-timer-frame-pt-br',
    story: 'hud-roundtimer--idle-pt-br'
  },
  {
    component: 'ChatInput',
    locale: 'pt-BR',
    reference: 'chat-input-frame-pt-br',
    story: 'hud-chatinput--closed-pt-br'
  },
  {
    component: 'AimDirection',
    locale: 'pt-BR',
    reference: 'aim-frame-pt-br',
    story: 'hud-aimdirection--match-start-pt-br'
  },
  {
    component: 'AimDirection',
    locale: 'pt-BR',
    reference: 'aim-bitmap-pt-br',
    story: 'hud-aimdirection--blank-pt-br'
  },
  {
    component: 'PowerBar',
    locale: 'pt-BR',
    reference: 'power-bar-frame-pt-br',
    story: 'hud-powerbar--empty-pt-br'
  },
  {
    component: 'Inventory',
    locale: 'pt-BR',
    reference: 'inventory-frame-pt-br',
    story: 'hud-inventory--match-start-pt-br'
  },
  {
    component: 'Inventory',
    locale: 'pt-BR',
    reference: 'inventory-bitmap-pt-br',
    story: 'hud-inventory--hidden-pt-br'
  }
];

/** The crops' folder (`work/t-409/crop-references.py`), from the repository root. */
export const REFERENCE_DIR = 'work/t-409/reference';

/** A rectangle `[x, y, width, height]`. */
type Rect = readonly [number, number, number, number];

/**
 * A rectangle of the frame in the element's own units.
 * @param rect the rectangle in frame units
 * @param box the element's box in frame units
 * @returns the rectangle relative to the box
 */
const relative = (rect: Rect, box: Rect): Rect => [
  rect[0] - box[0],
  rect[1] - box[1],
  rect[2],
  rect[3]
];

/** Where `bottom.png` sits in the 800x600 frame (`packages/design-system/src/components.ts` `BOTTOM_Y`). */
const BOTTOM_Y = 529;

/**
 * A reference's rectangle in frame units: a `bottom.png` crop is offset by where the bitmap sits; every other source
 * is in frame units already.
 * @param source the reference's crop
 * @param source.path the image
 * @param source.rect the crop in the image's pixels
 * @returns the rectangle in frame units
 */
export const referenceInFrame = (source: {
  readonly path: string;
  readonly rect: Rect;
}): Rect =>
  source.path.endsWith('/hud/bottom.png')
    ? [
        source.rect[0],
        source.rect[1] + BOTTOM_Y,
        source.rect[2],
        source.rect[3]
      ]
    : source.rect;

/**
 * The bands of the box a reference does not cover (a HUD bitmap that draws only part of its component, Inventory's
 * bar): the crop script pads the reference to the box there, and the comparison leaves them out (T-415).
 * @param covered the reference's rectangle in frame units
 * @param box the component's box
 * @returns the uncovered bands, in frame units
 */
const uncovered = (covered: Rect, box: Rect): readonly Rect[] => {
  // A crop the box's size covers it, wherever it was taken (a slot's frame crop may be any slot of the tray).
  if (covered[2] === box[2] && covered[3] === box[3]) return [];
  const bands: Rect[] = [
    [box[0], box[1], box[2], covered[1] - box[1]],
    [
      box[0],
      covered[1] + covered[3],
      box[2],
      box[1] + box[3] - covered[1] - covered[3]
    ],
    [box[0], covered[1], covered[0] - box[0], covered[3]],
    [
      covered[0] + covered[2],
      covered[1],
      box[0] + box[2] - covered[0] - covered[2],
      covered[3]
    ]
  ];
  return bands.filter((band) => band[2] > 0 && band[3] > 0);
};

/**
 * The tray's slot count and pitch (`INVENTORY_SLOTS`, `INVENTORY_SLOT_PITCH` of `@botzin/ui/hud/inventory`, which a
 * plain `bun` run of the runner cannot import: the entry loads the component's JSX; `hud-parity.test.ts` checks they
 * agree).
 */
export const TRAY = { pitch: 34, slots: 10 } as const;

/**
 * The Inventory's slot pictures, every slot's `InventorySlot` icon along the tray (T-415): the Inventory's own map has no
 * icon, but its slots draw placeholder art in stories, so they are left out as every icon is.
 * @returns the pictures' masks, in frame units
 */
const slotPictures = (): readonly {
  readonly name: string;
  readonly rect: Rect;
}[] => {
  const slot = GAME_COMPONENTS.InventorySlot;
  return Array.from({ length: TRAY.slots }, (_, index) =>
    slot.icons.map((icon, part) => ({
      name: `slot-${String(index)}-${String(part)}`,
      rect: [
        icon.rect[0] + index * TRAY.pitch,
        icon.rect[1],
        icon.rect[2],
        icon.rect[3]
      ] as const
    }))
  ).flat();
};

/**
 * The regions one comparison leaves out: the manifest's masks (unless the reference is the backdrop), the part of the
 * box the reference does not cover, and every icon of the component.
 * @param entry the comparison
 * @returns `name=x,y,w,h` values for `--mask`
 */
export const parityMasks = (entry: HudParity): readonly string[] => {
  const spec: ComponentSpec = GAME_COMPONENTS[entry.component];
  const box: Rect = spec.box;
  const reference = spec.references.find(({ id }) => id === entry.reference);
  const worldMasks =
    entry.backdrop === undefined ? (reference?.masks ?? []) : [];
  const outside =
    reference === undefined
      ? []
      : uncovered(referenceInFrame(reference.source), box);
  const masks: { readonly name: string; readonly rect: Rect }[] = [
    ...worldMasks.map((mask, index) => ({
      name: `world-${String(index)}`,
      rect: mask.rect
    })),
    ...outside.map((rect, index) => ({
      name: `outside-${String(index)}`,
      rect
    })),
    ...spec.icons.map((icon, index) => ({
      name: `icon-${String(index)}`,
      // ADR 0044: a Portuguese row masks each icon where the PT-BR bars put it.
      rect:
        (entry.locale === undefined
          ? undefined
          : spec.locales?.[entry.locale]?.icons?.[icon.name]) ?? icon.rect
    })),
    ...(entry.component === 'Inventory' ? slotPictures() : [])
  ];

  return masks.map(
    ({ name, rect }) => `${name}=${relative(rect, box).join(',')}`
  );
};

/**
 * The CLI arguments of one comparison: `parity <story> <reference.png> --mask ...`.
 * @param entry the comparison
 * @returns the arguments after `bun src/snapshots/cli.ts`
 */
export const parityArgs = (entry: HudParity): readonly string[] => [
  'parity',
  entry.story,
  `../../${REFERENCE_DIR}/${entry.component}/${entry.reference}.png`,
  ...parityMasks(entry).flatMap((mask) => ['--mask', mask]),
  ...(entry.backdrop === undefined ? [] : ['--backdrop', entry.backdrop]),
  ...(entry.glyphs === true ? ['--original-glyphs'] : [])
];
