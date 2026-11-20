// spec: docs/specs/ui/hud.md#inventory
// Inventory: the bottom bar's last section (`bottom.png` 448..799 x 18..71, T-409) with the tray's ten slots
// (`InvDlg`, `playGui.gui:295-302`, 455,552; slot 1 at 456 and slot i after it at `455 + i x 34`, `inventorySlotLeft`)
// and the mounted weapon's name above it (`MountedName`, `playGui.gui:371-377`). Paint comes from the synthetic tokens
// of its group (`synthetic.css`).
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
  bar: 'absolute [--gui-bar-bg:var(--game-inventory-bg)] [--gui-bar-bevel:var(--game-inventory-bevel)]',
  name: 'absolute flex items-center justify-end whitespace-nowrap text-game-inventory-weapon-name-fg',
  slot: 'absolute',
  slots: 'absolute inset-0',
  /** The tray sunk into the bar (ADR 0044): a ring outside it in the PT-BR bars, none in the English ones. */
  well: 'absolute pointer-events-none [box-shadow:var(--game-inventory-well-shadow)]'
} as const;

/** The tray's slot count: the bar draws ten (`bottom.png`), and the number labels run 1 to 9, then 0. */
export const INVENTORY_SLOTS = 10;

/**
 * `InvDlg`'s left in frame units, 455 (`playGui.gui:295-302`, decompiled), where the bar's empty fields start
 * (`bottom.png` 455..487, a grey column every 34 from 488): the slots from the second on are drawn at
 * `455 + 34 x i` (slot 2's tab from 502 in `work/t-417/frames/turn-running-mounted-slot.png`, T-415).
 */
export const INVENTORY_FIRST_X = 455;

/**
 * How far right of `INVENTORY_FIRST_X` the first slot is drawn: 1, `updateInv`'s `%x = 1` (`playGui.cs:58-80`,
 * decompiled). Slot 1 is drawn at 456 in both native frames (`work/t-175/a800-turn.png`,
 * `work/t-417/frames/turn-running-mounted-slot.png`: tab 469..488, number ink from 460, ammo ink to 485), slot 2
 * at 489, 33 further, not the 34 of `%x += %btnwid` (`HYPOTHESIS`: the relative sizing of `InvDlg` and
 * `PlayGuiItem`). The frames win (T-422).
 */
export const INVENTORY_FIRST_SLOT_SHIFT = 1;

/** The slots' top in frame units: `InvDlg` at y 552 (`playGui.gui:350-351`). */
export const INVENTORY_SLOT_Y = 552;

/** The slot pitch: `PlayGuiItem`'s width, 34 (`playGui.cs:57`, `dynamicObjectsGui.gui:583-596`). */
export const INVENTORY_SLOT_PITCH = 34;

/**
 * A slot's left in frame units, as the original draws it: an item is a `PlayGuiItem` button that `updateInv` places
 * (the first one shifted by `INVENTORY_FIRST_SLOT_SHIFT`); an empty slot is the bar's own field (`bottom.png`, at
 * `455 + 34 x i`).
 * @param index the slot's index
 * @param held whether the slot holds an item
 * @returns the left
 */
export const inventorySlotLeft = (index: number, held: boolean): number =>
  INVENTORY_FIRST_X +
  index * INVENTORY_SLOT_PITCH +
  (held && index === 0 ? INVENTORY_FIRST_SLOT_SHIFT : 0);

/**
 * A slot's number label: `%i + 1` for the first nine, then `0` (`script:base/client/playGui.cs:68-71`).
 * @param index the slot's index
 * @returns the label
 */
export const slotNumber = (index: number): string =>
  index < 9 ? String(index + 1) : '0';
