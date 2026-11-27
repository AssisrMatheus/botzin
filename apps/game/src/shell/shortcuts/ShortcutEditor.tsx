// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { HotkeyRecorder } from '@tanstack/hotkeys';
import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { type CommandId } from './app-hotkeys.ts';
import { shortcutStore } from './bindings.ts';
import {
  bindingLabel,
  commandLabel,
  useAppHotkeyList
} from './shortcut-labels.ts';

/** Props of `ShortcutEditor`. */
export type ShortcutEditorProps = {
  /** Optional extra classes on the editor root container. */
  readonly class?: string;
  /** Surface palette: `menu` (default, Classic Options blue display) or `hud` (dark in-match overlay). */
  readonly tone?: ShortcutEditorTone;
};

/** Visual surface for `ShortcutEditor`. */
export type ShortcutEditorTone = 'hud' | 'menu';

type RecorderStatusTone = 'conflict' | 'idle' | 'recording';

/** Records chords and sequences and checks both live and declared bindings. */
const useHotkeyRecorder = (
  id: () => CommandId,
  reject: () => void,
  finish: () => void
) => {
  const recorder = new HotkeyRecorder({
    detectConflicts: {
      /** Ignores the command being rebound. */
      exclude: (entry) => entry.options.appHotkeyId === id()
    },
    idleTimeoutMs: 800,
    maxSteps: Infinity,
    onCancel: finish,
    /** Backspace unassigns the edited binding. */
    onClear: () => {
      shortcutStore.setCustomHotkey(id(), null);
      finish();
    },
    /** Commits a validated recording. */
    onRecord: (binding, context) => {
      shortcutStore.setCustomHotkey(id(), binding, context);
      finish();
    },
    onReject: reject,
    recordTab: true,
    /** Rejects conflicts with every declared command. */
    validate: (binding, context) =>
      shortcutStore.findConflicts(id(), binding, context).length === 0
  });
  onCleanup(() => {
    recorder.destroy();
  });
  return recorder;
};

/** Styled editable keyboard bindings shared by Classic Options (`menu`) and the match overlay (`hud`). */
export const ShortcutEditor = (props: ShortcutEditorProps) => {
  const list = useAppHotkeyList();
  const [editing, setEditing] = createSignal<CommandId | null>(null);
  const [status, setStatus] = createSignal('');
  const [statusTone, setStatusTone] = createSignal<RecorderStatusTone>('idle');
  /** Active palette, defaulting to the Classic Options blue display surface. */
  const tone = () => props.tone ?? 'menu';
  /** True when rendering over a dark in-match HUD overlay. */
  const isHud = () => tone() === 'hud';
  const hasCustom = createMemo(() => list().some((row) => row.isCustom));

  /** Clears recording state once the recorder commits, clears or cancels. */
  const finish = () => {
    setEditing(null);
    setStatus('');
    setStatusTone('idle');
  };

  /** Reports a conflicting binding without discarding the active recording target. */
  const reject = () => {
    setStatus(m.port_shortcut_conflict());
    setStatusTone('conflict');
  };

  const recorder = useHotkeyRecorder(() => editing() ?? 'F1', reject, finish);

  /** Resets every customized binding back to its shipped default. */
  const resetAll = () => {
    recorder.stop();
    finish();
    for (const row of list()) {
      if (row.isCustom) shortcutStore.resetCustomHotkey(row.appHotkey.id);
    }
  };

  return (
    <div
      class={[
        'box-border flex flex-col gap-4 font-game-body text-[12px] leading-[1.25]',
        isHud() ? 'text-game-fg-inverse' : 'text-game-fg-default',
        props.class
      ]}
      data-testid="shortcut-editor"
      data-tone={tone()}
    >
      <div
        class={[
          'flex items-center justify-between gap-6 border-b pb-3',
          isHud()
            ? 'border-game-frame-line/35 text-game-fg-chat'
            : 'border-game-display-rim/55 text-game-fg-display'
        ]}
      >
        <div class="flex min-w-0 flex-1 items-center justify-between gap-4 font-game-heading text-[11px] font-bold uppercase">
          <span>{m.port_shortcut_column_action()}</span>
          <span>{m.port_shortcut_column_key()}</span>
        </div>
        <Show when={hasCustom()}>
          <button
            type="button"
            class={
              isHud()
                ? 'cursor-pointer border border-game-frame-line/60 bg-game-bg-backdrop-deep/85 px-5 py-1 font-game-heading text-[10px] leading-none font-bold text-game-fg-inverse uppercase hover:border-game-fg-chat hover:text-game-fg-chat'
                : 'cursor-pointer border-0 bg-game-button-face bg-(image:--game-gradient-button-face) px-5 py-1 font-game-heading text-[10px] leading-none font-bold text-game-fg-default uppercase shadow-game-bevel-raised hover:text-game-fg-interactive-hover'
            }
            onClick={resetAll}
          >
            {m.port_shortcut_reset_all()}
          </button>
        </Show>
      </div>

      <div class={status() ? 'block' : 'hidden'}>
        <p
          role="status"
          class={[
            'm-0 border px-6 py-3 font-game-heading text-[11px] leading-[1.25] font-bold',
            statusTone() === 'conflict'
              ? 'border-game-charge-high bg-game-bg-backdrop-deep/90 text-game-fg-message-6'
              : isHud()
                ? 'border-game-fg-accent bg-game-display-face-deep/90 text-game-fg-accent'
                : 'border-game-display-rim bg-game-display-face-active text-game-fg-default shadow-game-display-active'
          ]}
        >
          {status()}
        </p>
        <Show when={statusTone() !== 'idle'}>
          <p
            class={[
              'm-0 pt-2 text-[10px] leading-tight',
              isHud() ? 'text-game-fg-muted' : 'text-game-fg-display-dim'
            ]}
          >
            {m.port_shortcut_record_hint()}
          </p>
        </Show>
      </div>

      <ul class="m-0 flex list-none flex-col p-0">
        <For each={list()} keyed={false}>
          {(row) => {
            /** Reads the effective command for this row. */
            const command = () => row().appHotkey;
            /** Reads the stable command id. */
            const id = () => command().id;
            /** True while this row is actively capturing a new shortcut. */
            const isEditing = () => editing() === id();
            return (
              <li
                class={[
                  'flex min-h-22 items-center justify-between gap-6 border-b px-4 py-2',
                  isHud()
                    ? 'border-game-frame-line/15 odd:bg-game-fg-inverse/[0.03] hover:bg-game-fg-inverse/[0.08]'
                    : 'border-game-display-rim/25 odd:bg-game-display-face-light/25 hover:bg-game-display-face-bright/45'
                ]}
                data-editing={isEditing() ? '' : undefined}
              >
                <span class="min-w-0 flex-1 truncate pr-4">
                  {commandLabel(command())}
                </span>
                <div class="flex shrink-0 items-center gap-4">
                  <button
                    type="button"
                    aria-label={commandLabel(command())}
                    aria-pressed={isEditing() ? 'true' : 'false'}
                    class={[
                      'min-w-56 cursor-pointer px-5 py-2 text-center font-game-heading text-[11px] leading-none font-bold outline-none focus-visible:outline-(length:--game-border-width-hairline) focus-visible:outline-solid focus-visible:outline-game-fg-inverse',
                      isEditing()
                        ? isHud()
                          ? 'border border-game-fg-accent bg-game-display-face-deep text-game-fg-accent'
                          : 'border border-game-display-rim bg-game-display-face-active text-game-fg-default shadow-game-display-active'
                        : isHud()
                          ? 'border border-game-frame-line/55 bg-game-bg-backdrop-deep/85 text-game-fg-chat hover:border-game-fg-chat'
                          : 'border-0 bg-game-button-face bg-(image:--game-gradient-button-face) text-game-fg-default shadow-game-bevel-raised hover:text-game-fg-interactive-hover'
                    ]}
                    onClick={() => {
                      recorder.stop();
                      setEditing(id());
                      setStatus(m.port_shortcut_record());
                      setStatusTone('recording');
                      recorder.start();
                    }}
                  >
                    {bindingLabel(command())}
                  </button>
                  <Show when={row().isCustom}>
                    <button
                      type="button"
                      class={
                        isHud()
                          ? 'cursor-pointer border border-game-frame-line/45 bg-game-bg-backdrop-deep/75 px-4 py-2 font-game-heading text-[10px] leading-none font-bold text-game-fg-inverse hover:border-game-fg-chat hover:text-game-fg-chat'
                          : 'cursor-pointer border-0 bg-game-button-face bg-(image:--game-gradient-button-face) px-4 py-2 font-game-heading text-[10px] leading-none font-bold text-game-fg-default shadow-game-bevel-raised hover:text-game-fg-interactive-hover'
                      }
                      onClick={() => {
                        shortcutStore.resetCustomHotkey(id());
                      }}
                    >
                      {m.port_shortcut_reset()}
                    </button>
                  </Show>
                </div>
              </li>
            );
          }}
        </For>
      </ul>
    </div>
  );
};
