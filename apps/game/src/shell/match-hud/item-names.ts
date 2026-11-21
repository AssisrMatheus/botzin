// spec: docs/specs/ui/hud.md#inventory
// An item's description, as the HUD names a weapon: `MountedName`'s text and the slot's accessible name. The original
// reads it from `$Str::ItemDesc_<class>` (`script:base/client/playGui.cs:89`, `script:base/main.cs:636`), a language file
// string; the port's is the message of the same key in `@botzin/i18n` (`ItemDesc_SingleCannon`), so it follows the
// page's locale. Only the weapons the messages have are named.
import { m } from '../../../__generated__/paraglide/messages.js';

/** The compiled messages by key, for the keys made from a class name. */
const MESSAGES: Readonly<Record<string, unknown>> = m;

/**
 * The localized description of an item class, or undefined when no message names it.
 * @param item the item's class name (`SingleCannon`)
 * @returns the description
 */
export const itemDescription = (item: string): string | undefined => {
  const message =
    MESSAGES[`ItemDesc_${item}`] ?? MESSAGES[`port_weapon_${item}`];

  return typeof message === 'function'
    ? String((message as () => unknown)())
    : undefined;
};
