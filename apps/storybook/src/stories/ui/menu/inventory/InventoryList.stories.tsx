// spec: docs/specs/ui/storybook.md#story-files
import {
  type InventoryItem,
  InventoryList,
  type InventoryListProps
} from '@botzin/ui/menu/inventory';

import preview from '#storybook/preview';

/** Placeholder icon for the Avatar inventory and lobby stories. */
const STORY_ICON =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#182230"/><rect x="6" y="6" width="28" height="28" fill="#4f8cc9"/></svg>'
  );

/** Fixture items covering equipped, selected, and generation-mismatched states. */
const ITEMS = [
  {
    categoryLabel: 'Weapon',
    dx: 0,
    equipped: true,
    ht: 0,
    iconSrc: STORY_ICON,
    id: 1,
    iq: 0,
    label: 'G1 ASSAULT RIFLE',
    payload: 1,
    priceText: 'Free',
    selected: true,
    st: 30,
    tooltip:
      'Attack 30 · Range 25m · Weight 1\nA basic rifle with little wind drift.'
  },
  {
    categoryLabel: 'Engineering',
    dx: 0,
    equipped: false,
    genMismatch: true,
    ht: 0,
    iconSrc: STORY_ICON,
    id: 11,
    iq: 0,
    label: 'G2 TELEPORT GUN',
    payload: 2,
    priceText: '$420000/0',
    selected: false,
    st: 0
  }
] as const satisfies readonly InventoryItem[];

const meta = preview.meta({
  args: {
    activeStripText: 'active',
    items: ITEMS,
    mode: 'avatar' as const
  },
  argTypes: {
    mode: { control: 'select', options: ['avatar', 'lobby', 'shop'] }
  },
  component: InventoryList,
  /** Renders the pure inventory list in the selected layout mode. */
  render: (args: InventoryListProps) => <InventoryList {...args} />,
  title: 'Blocks/InventoryList'
});

/** Three-column avatar inventory grid with equipped and mismatched rows. */
export const Avatar = meta.story({});

/** Three-column shop grid showing `BuyItemBtn` tiles with stats and prices. */
export const Shop = meta.story({
  args: {
    items: [
      {
        ...ITEMS[0],
        iconSrc: new URL(
          '../../../../../../../originals/game/base/client/ui/menu/inventory/1_big.png',
          import.meta.url
        ).href
      },
      {
        ...ITEMS[1],
        iconSrc: new URL(
          '../../../../../../../originals/game/base/client/ui/menu/inventory/11_big.png',
          import.meta.url
        ).href
      }
    ],
    mode: 'shop',
    shopFrame: {
      down: new URL(
        '../../../../../../../originals/game/lang/en-us/base/client/ui/menu/avatar/slot01_d.png',
        import.meta.url
      ).href,
      hover: new URL(
        '../../../../../../../originals/game/lang/en-us/base/client/ui/menu/avatar/slot01_h.png',
        import.meta.url
      ).href,
      normal: new URL(
        '../../../../../../../originals/game/lang/en-us/base/client/ui/menu/avatar/slot01_n.png',
        import.meta.url
      ).href
    }
  }
});

/** Vertical room lobby loadout list with localized active strip caption. */
export const Lobby = meta.story({
  args: { activeStripText: 'ativado', mode: 'lobby' }
});
