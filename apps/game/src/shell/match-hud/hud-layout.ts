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

/**
 * The placement of an element: its site of the layer, and the offset from that site to its box in the 800x600 frame.
 * @param name the component
 * @returns the placement
 */
export const hudPlacement = (name: GameComponentName): Placement => {
  const site = SITES[name];
  const [x, y, width, height] = GAME_COMPONENTS[name].box;
  const right = site.endsWith('right');
  const bottom = site.startsWith('bottom');

  return {
    offset: [
      right ? x + width - classicFrame.width : x,
      bottom ? y + height - classicFrame.height : y
    ],
    selfSite: site,
    target: { kind: 'layer' },
    targetSite: site
  };
};
