// spec: docs/specs/ui/hud.md#inventoryslot
// InventorySlot: one tray cell (`PlayGuiItem`, `script:base/client/ui/dynamicObjectsGui.gui:583-680`, 34x41): the tab with
// the ammo, the slot number beside it and the field with the weapon's picture, blue and black, or lime when mounted
// (`weapons/singlecannon_n.png`, `_d.png`, T-409). The state is `data-mounted` on the root; the parts read it through
// `group-data-mounted:`. Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const inventorySlotRecipe = cva({
  base: 'group relative box-border shrink-0 overflow-visible select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const inventorySlotParts = {
  ammo: 'absolute flex items-center justify-end whitespace-nowrap text-game-inventory-slot-ammo-fg',
  field: 'absolute',
  number:
    'absolute flex items-center whitespace-nowrap text-game-inventory-slot-number-fg',
  tab: 'absolute bg-(--game-inventory-slot-tab-bg) shadow-(--game-inventory-slot-tab-shadow) group-data-mounted:bg-(--game-inventory-slot-tab-bg-mounted) group-data-mounted:shadow-(--game-inventory-slot-tab-shadow-mounted)'
} as const;
