// spec: docs/specs/ui/hud.md#layout
// Where each match HUD element sits in the Classic scale layer (`@botzin/ui-behaviours`, ADR 0035): anchored to a site
// of the layer with the offset that puts its box where the original's 800x600 frame has it (the design system's
// `GAME_COMPONENTS` boxes, measured on `top.png`, `bottom.png` and the native capture). At multiplier 1 the layer is
// exactly the 800x600 frame, so every element lands on the original's pixels; at a larger multiplier the layer has
// fewer units and each element keeps its size in units and its site: the top bar's sections stay at the top corners, the
// bottom bar's at the bottom ones, the chat log above the bottom bar.
import type { GameComponentName } from '@botzin/design-system/components';
import type { AnchorSite, Placement } from '@botzin/ui-behaviours/anchor';

import { GAME_COMPONENTS } from '@botzin/design-system/components';
import { classicFrame } from '@botzin/ui-behaviours/scale';

/** The site each element keeps, by component. */
const SITES: Readonly<Record<GameComponentName, AnchorSite>> = {
  AimDirection: 'bottom-left',
  ChatInput: 'bottom-left',
  ChatWindow: 'bottom-left',
  GameLeaderboard: 'top-left',
  Inventory: 'bottom-right',
  InventorySlot: 'bottom-right',
  MOTDArea: 'top-left',
  PowerBar: 'bottom-left',
  RoundTimer: 'top-right',
  Score: 'top-left',
  TeamBalance: 'top-left'
};

/** The elements that sit above the bottom bar and drop to the frame's bottom when the bar is not drawn. */
const ABOVE_BAR: ReadonlySet<GameComponentName> = new Set([
  'ChatInput',
  'ChatWindow'
]);

/**
 * The height of the bottom bar's sections (aim and power), in frame units: how far the chat drops while the bar is
 * not drawn (a spectator in the free camera).
 */
export const BAR_DROP: number =
  classicFrame.height - GAME_COMPONENTS.AimDirection.box[1];

/**
 * How far an element drops when the bottom bar is not drawn.
 * @param name the component
 * @param barShown whether the bottom bar is drawn
 * @returns frame units to move down: the bar's height for the chat, else 0
 */
export const barDrop = (name: GameComponentName, barShown: boolean): number =>
  !barShown && ABOVE_BAR.has(name) ? BAR_DROP : 0;

/**
 * The placement of an element: its site of the layer, and the offset from that site to its box in the 800x600 frame.
 * @param name the component
 * @param barShown whether the bottom bar is drawn; when not, the chat drops by the bar's height
 * @returns the placement
 */
export const hudPlacement = (
  name: GameComponentName,
  barShown = true
): Placement => {
  const site = SITES[name];
  const [x, y, width, height] = GAME_COMPONENTS[name].box;
  const right = site.endsWith('right');
  const bottom = site.startsWith('bottom');

  return {
    offset: [
      right ? x + width - classicFrame.width : x,
      bottom ? y + height - classicFrame.height + barDrop(name, barShown) : y
    ],
    selfSite: site,
    target: { kind: 'layer' },
    targetSite: site
  };
};
