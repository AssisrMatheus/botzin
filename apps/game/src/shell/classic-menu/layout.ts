// spec: docs/specs/ui/classic-menu.md#control-layout
import type { MenuPlacement } from '@botzin/ui/menu';

/** A static control with its absolute position in the fitted 800 by 600 frame. */
export type MenuControl = MenuPlacement &
  SourceControl & { readonly visible: boolean };

/** All controls declared by a GUI file, including nested panels and text fields. */
export type MenuLayouts = Readonly<Record<string, readonly SourceControl[]>>;

/** A control exported by the Rust asset pack. Parent indices precede their children in paint order. */
type SourceControl = {
  readonly fields: Readonly<Record<string, string>>;
  readonly line: number;
  readonly name: string;
  readonly parent: null | number;
  readonly type: string;
};

/** A position or extent in Torque's space-separated pair format. */
const pair = (value: string | undefined) =>
  (value ?? '0 0').split(/\s+/u).map(Number);

/** Accumulates nested offsets and inherited visibility without changing sibling paint order. */
export function placeMenuControls(
  layouts: MenuLayouts,
  file: string,
  portugueseArt = false
): readonly MenuControl[] {
  const placed: MenuControl[] = [];
  for (const control of layouts[file] ?? []) {
    const parent = control.parent === null ? undefined : placed[control.parent];
    const [x = 0, y = 0] = pair(control.fields.position);
    const [width = 0, height = 0] = pair(control.fields.extent);
    // In the BR lobby/bg_lobby.png the blue selector starts at x=108 (EN x=59).
    // Its right edge is shared; the original GUI coordinates fit the English bitmap.
    const compactBot = portugueseArt && file === 'gameLobbyGui.gui';
    const localX =
      compactBot && control.name === 'GameLobbyBotDec'
        ? 111
        : compactBot && control.name === 'GameLobbyBotName'
          ? 127
          : x;
    // findContactsDlg.gui:113 copies the 400-wide MessageBoxOkDlg.gui title bar into a 284-wide
    // panel. Keep the message box's five-unit right inset when the declared X falls outside.
    const strayClose =
      file === 'findContactsDlg.gui' &&
      control.fields.bitmap === './menu/buddylist/b03' &&
      parent !== undefined &&
      localX + width > parent.width;
    placed.push({
      ...control,
      height,
      id: `${file}:${String(control.line)}`,
      left:
        (parent?.left ?? 0) + (strayClose ? parent.width - width - 5 : localX),
      top: (parent?.top ?? 0) + y,
      visible: parent?.visible !== false && control.fields.visible !== '0',
      width: compactBot && control.name === 'GameLobbyBotName' ? 65 : width
    });
  }
  return placed;
}
