// spec: docs/specs/ui/storybook.md#visual-snapshots
// spec: docs/specs/ui/hud.md#parity-snapshots
// The HUD elements' parity plan (T-413): which story shows which state of the original, against which reference crop
// of the design system's manifest (`@botzin/design-system/components`, T-409, T-417), with which regions left out.
// The closing phase of T-403 runs it: one `parity <story-id> <reference.png> --mask ...` call per entry
// (`parityArgs`), on the real GPU, with the crops `work/t-409/crop-references.py` writes. The masks are in the element's own units (its box's top-left
// is 0,0): the manifest's masks (the world behind a scrim), and every icon, since stories draw placeholder atlases,
// never the original's art.
import {
  GAME_COMPONENTS,
  type GameComponentName
} from '@botzin/design-system/components';

/** One parity comparison. */
export type HudParity = {
  readonly component: GameComponentName;
  /** The reference's id in the component's `references`. */
  readonly reference: string;
  /** The story's id (`hud-<component>--<story>`). */
  readonly story: string;
};

/** Every state a story poses against a reference of the original. */
export const HUD_PARITY: readonly HudParity[] = [
  {
    component: 'Score',
    reference: 'score-frame',
    story: 'hud-score--match-start'
  },
  {
    component: 'Score',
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
    reference: 'round-timer-frame',
    story: 'hud-roundtimer--idle'
  },
  {
    component: 'RoundTimer',
    reference: 'round-timer-dressed',
    story: 'hud-roundtimer--fifteen'
  },
  {
    component: 'GameLeaderboard',
    reference: 'leaderboard-frame',
    story: 'hud-gameleaderboard--alone'
  },
  {
    component: 'GameLeaderboard',
    reference: 'leaderboard-dressed',
    story: 'hud-gameleaderboard--full'
  },
  {
    component: 'ChatWindow',
    reference: 'chat-window-frame',
    story: 'hud-chatwindow--match-start'
  },
  {
    component: 'ChatWindow',
    reference: 'chat-window-dressed',
    story: 'hud-chatwindow--colour-codes'
  },
  {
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

/**
 * The regions one comparison leaves out: the manifest's masks and every icon of the component.
 * @param entry the comparison
 * @returns `name=x,y,w,h` values for `--mask`
 */
export const parityMasks = (entry: HudParity): readonly string[] => {
  const spec = GAME_COMPONENTS[entry.component];
  const box: Rect = spec.box;
  const reference = spec.references.find(({ id }) => id === entry.reference);
  const masks: { readonly name: string; readonly rect: Rect }[] = [
    ...(reference?.masks ?? []).map((mask, index) => ({
      name: `world-${String(index)}`,
      rect: mask.rect
    })),
    ...spec.icons.map((icon, index) => ({
      name: `icon-${String(index)}`,
      rect: icon.rect
    }))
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
  ...parityMasks(entry).flatMap((mask) => ['--mask', mask])
];
