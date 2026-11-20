// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#inventoryslot
import { InventorySlot } from '@botzin/ui/hud/inventory-slot';

import preview from '#storybook/preview';

import { WithPlaceholderAtlases } from '../../../support.tsx';

const meta = preview.meta({
  args: { ammo: 100, item: 'singlecannon', mounted: false, number: '1' },
  argTypes: {
    item: { control: 'text' },
    mounted: { control: 'boolean' }
  },
  component: InventorySlot,
  /** Draws the slot with the placeholder weapon pictures. */
  render: (args) => (
    <WithPlaceholderAtlases>
      <InventorySlot {...args} />
    </WithPlaceholderAtlases>
  ),
  title: 'HUD/InventorySlot'
});

/** Slot 1, SingleCannon with 100 rounds, idle (parity `inventory-slot-frame`, the picture masked). */
export const Idle = meta.story({
  args: { ammo: 100, item: 'singlecannon', mounted: false, number: '1' }
});

/** Slot 2, mounted, 5 rounds, as `work/t-417/frames/turn-running-mounted-slot.png` (parity `inventory-slot-mounted-hud`). */
export const Mounted = meta.story({
  args: { ammo: 5, item: 'singlecannon', mounted: true, number: '2' }
});

/** An empty slot of the bar: no number, no ammo, no picture. */
export const Empty = meta.story({
  args: { ammo: undefined, item: undefined, number: undefined }
});
