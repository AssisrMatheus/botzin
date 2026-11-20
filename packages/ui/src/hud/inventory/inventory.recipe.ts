// spec: docs/specs/ui/hud.md#inventory
// Inventory: the bottom bar's last section (`bottom.png` 448..799 x 18..71, T-409) with the tray's ten slots
// (`InvDlg`, `playGui.gui:350-351`, 455,552; slot i at `1 + i x 34`, `playGui.cs:56-79`) and the mounted weapon's name
// above it (`MountedName`, `playGui.gui:371-377`). Paint comes from the synthetic tokens of its group (`synthetic.css`).
import { cva } from '../../lib/cva.ts';
import { baseVariants } from '../../lib/variants.ts';

/** The element's classes. */
export const inventoryRecipe = cva({
  base: 'relative box-border shrink-0 overflow-hidden select-none',
  defaultVariants: { preset: 'classic', theme: 'original' },
  variants: baseVariants
});

/** The classes of each part. */
export const inventoryParts = {
  bar: 'absolute [--gui-bar-bg:var(--game-inventory-bg)]',
  name: 'absolute flex items-center justify-end whitespace-nowrap text-game-inventory-weapon-name-fg',
  slot: 'absolute',
  slots: 'absolute inset-0'
} as const;

/** The tray's slot count: the bar draws ten (`bottom.png`), and the number labels run 1 to 9, then 0. */
export const INVENTORY_SLOTS = 10;

/** The first slot's left in frame units: `InvDlg` at 455 plus `%x = 1` (`playGui.cs:56`). */
export const INVENTORY_FIRST_X = 456;

/** The slots' top in frame units: `InvDlg` at y 552 (`playGui.gui:350-351`). */
export const INVENTORY_SLOT_Y = 552;

/** The slot pitch: `PlayGuiItem`'s width, 34 (`playGui.cs:57`, `dynamicObjectsGui.gui:583-596`). */
export const INVENTORY_SLOT_PITCH = 34;

/**
 * A slot's number label: `%i + 1` for the first nine, then `0` (`script:base/client/playGui.cs:68-71`).
 * @param index the slot's index
 * @returns the label
 */
export const slotNumber = (index: number): string =>
  index < 9 ? String(index + 1) : '0';
