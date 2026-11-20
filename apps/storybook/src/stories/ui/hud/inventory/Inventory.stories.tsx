// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/hud.md#inventory
import { Inventory } from '@botzin/ui/hud/inventory';
import { InventorySlot } from '@botzin/ui/hud/inventory-slot';

import preview from '#storybook/preview';

import { WithPlaceholderAtlases } from '../../../support.tsx';

const meta = preview.meta({
  args: {
    items: [{ ammo: 100, item: 'singlecannon', mounted: false }],
    shown: true,
    weaponName: null
  },
  argTypes: { items: { control: 'object' }, weaponName: { control: 'object' } },
  component: Inventory,
  /** Draws the tray with the placeholder weapon pictures. */
  render: (args) => (
    <WithPlaceholderAtlases>
      <Inventory {...args} />
    </WithPlaceholderAtlases>
  ),
  subcomponents: { InventorySlot },
  title: 'HUD/Inventory'
});

/** Slot 1 holds SingleCannon, nothing mounted, no name: the original's frame at match start (parity `inventory-frame`). */
export const MatchStart = meta.story({
  args: { items: [{ ammo: 100, item: 'singlecannon', mounted: false }] }
});

/** Two weapons, the second mounted, as `work/t-417/frames/turn-running-mounted-slot.png` (parity `inventory-mounted`). */
export const Mounted = meta.story({
  args: {
    items: [
      { ammo: 100, item: 'singlecannon', mounted: false },
      { ammo: 5, item: 'singlecannon', mounted: true }
    ]
  }
});

/** The tray hidden (the client does not control its bot): the bar's ten empty slots (parity `inventory-bitmap`). */
export const Hidden = meta.story({ args: { shown: false } });

/** The mounted weapon's name, shown for 2 s after the change. Tagged out of snapshots: it hides. */
export const WeaponName = meta.story({
  args: {
    items: [{ ammo: 100, item: 'singlecannon', mounted: true }],
    weaponName: { holdMs: 2000, text: 'G1 SINGLE CANNON' }
  },
  tags: ['no-snapshot']
});

/** Slot 1 with SingleCannon on the PT-BR bar (parity `inventory-frame-pt-br`). */
export const MatchStartPtBr = meta.story({
  args: { items: [{ ammo: 100, item: 'singlecannon', mounted: false }] },
  globals: { locale: 'pt-BR' }
});

/** Ten empty slots on the PT-BR bar (parity `inventory-bitmap-pt-br`). */
export const HiddenPtBr = meta.story({
  args: { shown: false },
  globals: { locale: 'pt-BR' }
});
