// The Classic HUD's weapon tray rule (T-213): one `PlayGuiItem` per tray of the server's `setInv`, drawn by
// `PlayGui::updateInv` (`script:base/client/playGui.cs:53-96`). Pure: it copies the simulation's tray list
// (`HudView.tray`, computed in Rust by `packages/sim/src/tray.rs`) and lays it out; no rule lives here
// (INV-STRUCTURE-005).
import type { TrayView } from '@botzin/snapshot/types';

/**
 * `%btnwid = getWord(PlayGuiItem.getExtent(), 0)` (`playGui.cs:57`): `PlayGuiItem` is 34 x 41
 * (`script:base/client/ui/dynamicObjectsGui.gui:583-596`).
 */
export const TRAY_SLOT_WIDTH = 34;

/** `%x = 1` (`playGui.cs:56`): the first slot's left inside `InvDlg`. */
export const TRAY_FIRST_X = 1;

/** `PlayGuiItem` extent: the slot's height (`dynamicObjectsGui.gui:583-596`). */
export const TRAY_SLOT_HEIGHT = 41;

/** One slot of the tray as the Classic HUD draws it. */
export type TraySlot = {
  /** The ammo text (`%btn.getObject("1").setValue(%tray.ammo)`, `playGui.cs:75`). */
  readonly ammoText: string;
  /** The bitmap under `weapons/` (`_d` mounted, `_n` otherwise). */
  readonly bitmap: string;
  /** The slot number: `%i + 1` for `%i < 9`, else `0` (`playGui.cs:68-71`). */
  readonly label: string;
  /** The slot's left inside `InvDlg`: `1 + i * 34` (`playGui.cs:77-79`). */
  readonly left: number;
  /** The tray is mounted (`%btn.setValue(1)`, `playGui.cs:82`). */
  readonly mounted: boolean;
};

/**
 * The bitmap of a tray: `%btn.setBitmap("base/client/ui/weapons/" @ strlwr(className))` (`playGui.cs:63-65`); the
 * `GuiBitmapButtonCtrl` of a `ToggleButton` picks `_n` normally and `_d` when its value is 1 (pressed).
 */
export const trayBitmap = (item: string, mounted: boolean) =>
  `weapons/${item.toLowerCase()}_${mounted ? 'd' : 'n'}.png`;

/** Lays out `tray`: one slot per entry, in order. */
const layout = (tray: readonly TrayView[]): readonly TraySlot[] =>
  tray.map((entry, index) => ({
    ammoText: String(entry.ammo),
    bitmap: trayBitmap(entry.item, entry.mounted),
    label: index < 9 ? String(index + 1) : '0',
    left: TRAY_FIRST_X + index * TRAY_SLOT_WIDTH,
    mounted: entry.mounted
  }));

/** The slots of each tray list seen, so a list that did not change (the reader reuses it) is laid out once. */
const cache = new WeakMap<readonly TrayView[], readonly TraySlot[]>();

/** No slot: the tray is hidden (`PlayGui::hideInv`, `playGui.cs:98-101`) or empty. */
const NO_SLOTS: readonly TraySlot[] = [];

/**
 * The slots to draw: none while the tray is hidden (the client does not control the bot, `hasBot` false), else one
 * per tray of the list.
 */
export const traySlots = (
  tray: readonly TrayView[] | undefined,
  shown: boolean
): readonly TraySlot[] => {
  if (!shown || tray === undefined || tray.length === 0) {
    return NO_SLOTS;
  }

  let slots = cache.get(tray);

  if (slots === undefined) {
    slots = layout(tray);
    cache.set(tray, slots);
  }

  return slots;
};
