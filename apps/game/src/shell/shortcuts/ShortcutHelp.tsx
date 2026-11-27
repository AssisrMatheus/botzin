// spec: docs/specs/ui/hud.md#keyboard-shortcuts
// Original F1 help panel: script:base/client/ui/helpList.gui (200x334 at 600,39; HelpHudBorderProfile /
// helplistHudBorderArray.png, hudfill.png scrim, ChatHudTextProfile yellow header, HudTextProfile yellow key column
// 0..87 + white description column 87..end) and script:base/client/default.bind.cs:638-689 ($RemapName / $RemapCmd).
import { createSignal, For, onCleanup, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { type CommandId } from './app-hotkeys.ts';
import { shortcutStore } from './bindings.ts';
import { helpBindingLabel } from './shortcut-labels.ts';

/** Props of `ShortcutHelp`. */
export type ShortcutHelpProps = {
  /** Optional extra classes on the outer frame (e.g. width or positioning from the parent dialog). */
  readonly class?: string;
  /** Optional callback to close the help view; renders a compact header action when supplied. */
  readonly onClose?: () => void;
  /** Optional callback to open the full keybinding editor; renders a footer action when supplied. */
  readonly onEdit?: () => void;
};

/** One row of the original F1 `HelpListGuiList` (`helpList.gui:99-111`, `default.bind.cs:638-689`). */
type HelpRowSpec =
  | {
      readonly command: CommandId;
      readonly id: string;
      readonly label: () => string;
    }
  | {
      readonly fixedKey: string;
      readonly id: string;
      readonly label: () => string;
    };

/**
 * Exact 18 rows of `HelpListGui::update`: `ESC` (`MsgGameHelpOptions`) followed by the 17 `$RemapName`/`$RemapCmd`
 * entries in `default.bind.cs:638-689`. Mouse trigger uses `MOUSE1` (`getMapDisplayName` in `optionsMenuGui.cs:391`).
 */
const ORIGINAL_HELP_ROWS: readonly HelpRowSpec[] = [
  { command: 'Escape', id: 'Escape', label: m.MsgGameHelpOptions },
  { command: 'KeyW', id: 'KeyW', label: m.KeyMoveForward },
  { command: 'KeyS', id: 'KeyS', label: m.KeyMoveBackward },
  { command: 'KeyA', id: 'KeyA', label: m.KeyMoveLeft },
  { command: 'KeyD', id: 'KeyD', label: m.KeyMoveRight },
  { command: 'Space', id: 'Space', label: m.KeyJump },
  { fixedKey: 'MOUSE1', id: 'mouseTrigger', label: m.KeyMouseTrigger },
  { command: 'Tab', id: 'Tab', label: m.KeyTabPlayers },
  { command: 'KeyZ', id: 'KeyZ', label: m.KeyToggleFreeLook },
  { command: 'KeyE', id: 'KeyE', label: m.KeySetFirstPerson },
  { command: 'KeyR', id: 'KeyR', label: m.KeyToggleZoomFOV },
  { command: 'KeyQ', id: 'KeyQ', label: m.KeySetCameraBlimp },
  { command: 'KeyT', id: 'KeyT', label: m.KeyToggleTrajectory },
  { command: 'KeyU', id: 'KeyU', label: m.KeyToggleMessageHud },
  { command: 'KeyY', id: 'KeyY', label: m.KeyTeamMessageHud },
  { command: 'PageUp', id: 'PageUp', label: m.KeyPageMessageHudUp },
  { command: 'PageDown', id: 'PageDown', label: m.KeyPageMessageHudDown },
  { command: 'F2', id: 'F2', label: m.KeyTogglePlayerList }
];

/** Subscribes to `shortcutStore` and resolves the 18 live F1 help rows. */
const useOriginalHelpRows = () => {
  /** Reads the effective uppercase key labels for all 18 original help rows. */
  const snapshot = () =>
    ORIGINAL_HELP_ROWS.map((row) => ({
      id: row.id,
      key:
        'fixedKey' in row
          ? row.fixedKey
          : helpBindingLabel(shortcutStore.appHotkeys[row.command]),
      label: row.label()
    }));
  const [rows, setRows] = createSignal(snapshot());
  const sub = shortcutStore.store.subscribe(() => setRows(snapshot()));
  onCleanup(() => {
    sub.unsubscribe();
  });
  return rows;
};

/**
 * Original F1 in-match help overlay content (`HelpListGui`, `helpList.gui`): hairline frame with dark 8-unit foot and
 * bottom-left chamfer (`helplistHudBorderArray.png`), translucent scrim (`hudfill.png`), yellow title (`MsgGameHelpTitle`),
 * and the 18 yellow-key / white-description rows reflecting live bindings.
 */
export const ShortcutHelp = (props: ShortcutHelpProps) => {
  const rows = useOriginalHelpRows();
  return (
    <section
      aria-label={m.port_shortcut_help_label()}
      class={[
        // Mirror of GameLeaderboard's Frame: bottom-LEFT 8-unit chamfer (`helplistHudBorderArray.png`) and 8-unit foot.
        'relative box-border grid h-334 w-200 grid-rows-[24px_minmax(0,1fr)_auto] overflow-hidden select-none',
        'border-(length:--game-border-width-hairline) border-solid border-game-frame-line bg-game-bg-scrim',
        '[clip-path:polygon(0_0,100%_0,100%_100%,calc(8*var(--game-space-unit))_100%,0_calc(100%-8*var(--game-space-unit)))]',
        "pb-(--game-border-width-frame-foot) after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-(--game-border-width-frame-foot) after:bg-(image:--game-gradient-frame-foot) after:content-['']",
        props.class
      ]}
      data-testid="shortcut-help"
    >
      <header class="flex h-24 items-center justify-between px-4 pt-2">
        <span class="typo-body overflow-hidden whitespace-pre text-game-fg-chat">
          {m.MsgGameHelpTitle()}
        </span>
        <Show when={props.onClose}>
          {(close) => (
            <button
              type="button"
              class="cursor-pointer border-0 bg-transparent px-2 font-game-heading text-[11px] leading-none font-bold text-game-fg-chat hover:text-game-fg-inverse"
              onClick={() => {
                close()();
              }}
            >
              {m.port_resume()}
            </button>
          )}
        </Show>
      </header>

      <ul
        data-shortcut-scroll=""
        class="m-0 min-h-0 list-none overflow-y-auto overscroll-contain px-2"
      >
        <For each={rows()} keyed={(row) => row.id}>
          {(row) => (
            <li class="typo-body grid min-h-15 grid-cols-[calc(87*var(--game-space-unit))_minmax(0,1fr)] items-center">
              <kbd class="overflow-hidden pl-3 font-game-body text-ellipsis whitespace-nowrap text-game-fg-chat">
                {row().key}
              </kbd>
              <span class="overflow-hidden pl-2 text-ellipsis whitespace-nowrap text-game-fg-inverse">
                {row().label}
              </span>
            </li>
          )}
        </For>
      </ul>

      <Show when={props.onEdit}>
        {(edit) => (
          <footer class="flex justify-end border-t border-game-frame-line/30 px-6 py-4">
            <button
              type="button"
              class="cursor-pointer border border-game-frame-line/60 bg-game-bg-backdrop-deep/85 px-6 py-2 font-game-heading text-[10px] leading-none font-bold text-game-fg-chat uppercase hover:border-game-fg-chat hover:text-game-fg-inverse"
              onClick={() => {
                edit()();
              }}
            >
              {m.port_shortcut_edit_keys()}
            </button>
          </footer>
        )}
      </Show>
    </section>
  );
};
