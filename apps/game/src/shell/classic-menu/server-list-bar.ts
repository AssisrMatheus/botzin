import type { MenuControl } from './layout.ts';

/** The original Update button's command; the port refreshes the list on its own instead. */
const UPDATE_COMMAND = 'ServerListMenuGui.queryServers();';
/** The Back button's command, which takes the Update slot. */
const BACK_COMMAND = 'ServerListMenuGui.goBack();';

/**
 * Drops the original Update button from the server-list bar and moves Back into its slot, so the empty space joins
 * the bar's already empty left end. The hidden control stays in the array because children refer to parents by index.
 */
// spec: docs/specs/ui/classic-menu.md#control-layout
export function withoutUpdateButton(
  controls: readonly MenuControl[]
): readonly MenuControl[] {
  const update = controls.find((c) => c.fields.command === UPDATE_COMMAND);
  if (!update) return controls;
  return controls.map((c) => {
    if (c === update)
      return { ...c, fields: { ...c.fields, visible: '0' }, visible: false };
    if (c.fields.command === BACK_COMMAND && c.parent === update.parent)
      return { ...c, left: update.left };
    return c;
  });
}
