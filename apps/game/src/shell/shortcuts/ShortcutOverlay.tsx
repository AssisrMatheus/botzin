// script:base/client/ui/helpList.gui:88-125 and default.bind.cs:629 (Escape release).
import {
  type AppHotkey,
  formatForDisplay,
  getHotkeyManager,
  getKeyStateTracker,
  HotkeyRecorder
} from '@tanstack/hotkeys';
import {
  getHotkeyRegistrationViews,
  isHotkeyHintVisible
} from '@tanstack/hotkeys/adapter';
import {
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  useContext
} from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { ClassicMatchContext } from '../classic-menu/match-context.ts';
import { type CommandId } from './app-hotkeys.ts';
import { shortcutStore, useHotkey } from './bindings.ts';
import { HotkeysProvider } from './HotkeysProvider.tsx';

/** Subscribes to the declared list, including actions that have not registered yet. */
const useAppHotkeyList = () => {
  /** Reads effective bindings from the profile. */
  const rows = () => shortcutStore.getList(getHotkeyRegistrationViews());
  const [list, setList] = createSignal(rows());
  const subscription = shortcutStore.store.subscribe(() => setList(rows()));
  onCleanup(() => {
    subscription.unsubscribe();
  });
  return list;
};

/** Localizes the action, including the number of an inventory slot or gesture. */
const commandLabel = (action: AppHotkey) => {
  const messages: Readonly<Record<string, unknown>> = m;
  const message = messages[action.meta?.name ?? ''];
  const number = /^(?:Digit|gesture)(\d)$/u.exec(action.id)?.[1];
  const label =
    typeof message === 'function' ? (message as () => string)() : action.id;
  return number === undefined
    ? label
    : label + ' ' + (action.id === 'gesture0' ? '10' : number);
};

/** The effective shortcut's platform label, also used after an action is unbound. */
const bindingLabel = (action: AppHotkey) =>
  action.hotkey ? formatForDisplay(action.hotkey) : '—';

/** Tracks modifier hints for commands with active registrations. */
const useHotkeyHint = () => {
  const [labels, setLabels] = createSignal('');
  onSettled(() => {
    const tracker = getKeyStateTracker();
    /** Rebuilds the visible labels when a modifier or its keyboard scope changes. */
    const update = () => {
      const keys = tracker.getHeldKeys();
      setLabels(
        Object.values(shortcutStore.appHotkeys)
          .filter((action) =>
            isHotkeyHintVisible(action, keys, {}, shortcutStore)
          )
          .map((action) => bindingLabel(action) + ' ' + commandLabel(action))
          .join(' · ')
      );
    };
    const sub = tracker.store.subscribe(update);
    const scopes = getHotkeyManager().scopes.subscribe(update);
    return () => {
      sub.unsubscribe();
      scopes.unsubscribe();
    };
  });
  return labels;
};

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

/** Editable bindings shared by the match dialog and the classic keys panel. */
export const ShortcutEditor = () => {
  const list = useAppHotkeyList();
  const [editing, setEditing] = createSignal<CommandId>('F1');
  const [status, setStatus] = createSignal('');
  const recorder = useHotkeyRecorder(
    editing,
    () => setStatus(m.port_shortcut_conflict()),
    () => setStatus('')
  );
  return (
    <>
      <p role="status">{status()}</p>
      <For each={list()} keyed={false}>
        {(row) => {
          /** Reads the effective command for this row. */
          const command = () => row().appHotkey;
          /** Reads the stable command id. */
          const id = () => command().id;
          return (
            <div class="flex items-center justify-between gap-2">
              <span>{commandLabel(command())}</span>
              <button
                type="button"
                aria-label={commandLabel(command())}
                onClick={() => {
                  recorder.stop();
                  setEditing(id());
                  setStatus(m.port_shortcut_record());
                  recorder.start();
                }}
              >
                {bindingLabel(command())}
              </button>
              <Show when={row().isCustom}>
                <button
                  type="button"
                  onClick={() => {
                    shortcutStore.resetCustomHotkey(id());
                  }}
                >
                  {m.port_shortcut_reset()}
                </button>
              </Show>
            </div>
          );
        }}
      </For>
    </>
  );
};

/** Exclusive keyboard editor opened from F1 or the match menu. */
const ShortcutDialog = (props: {
  readonly close: () => void;
  readonly menu: boolean;
}) => {
  let dialog: HTMLDialogElement | undefined;
  const [settings, setSettings] = createSignal(false);
  onSettled(() => {
    const manager = getHotkeyManager();
    if (document.pointerLockElement) document.exitPointerLock();
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute('open', '');
    const top = useHotkey(
      'sheetTop',
      () => dialog?.scrollTo({ top: 0 }),
      document
    );
    const close = manager.register('Escape', props.close, {
      scope: 'keyboard-dialog'
    });
    const help = shortcutStore.appHotkeys.F1.hotkey;
    const toggle = help
      ? manager.register(help, props.close, { scope: 'keyboard-dialog' })
      : undefined;
    return () => {
      top();
      close.unregister();
      toggle?.unregister();
    };
  });
  return (
    <dialog
      ref={(element) => {
        dialog = element;
      }}
      onCancel={(event) => {
        event.preventDefault();
        props.close();
      }}
      aria-modal="true"
      aria-label={m.MsgGameHelpOptions()}
      class="pointer-events-auto absolute right-2 top-8 z-50 max-h-[85%] w-80 overflow-auto bg-slate-950 p-3 text-sm text-white"
    >
      <header class="flex justify-between">
        <strong>{m.MsgGameHelpOptions()}</strong>
        <button
          type="button"
          onClick={() => {
            props.close();
          }}
        >
          {m.port_resume()}
        </button>
      </header>
      <Show when={props.menu && !settings()}>
        <a
          href="./"
          onClick={(event) => {
            if (!window.confirm(m.MsgEndMissionMsg())) event.preventDefault();
          }}
        >
          {m.MsgEndMissionTitle()}
        </a>
        <a
          href="./"
          onClick={(event) => {
            if (!window.confirm(m.MsgInGameQuitMsg())) event.preventDefault();
          }}
        >
          {m.MsgInGameQuitTitle()}
        </a>
        <button
          type="button"
          onClick={() => {
            window.alert(m.MsgInfoChargeMsg());
          }}
        >
          {m.port_contacts()}
        </button>
        <button type="button" onClick={() => setSettings(true)}>
          {m.MsgGameHelpOptions()}
        </button>
      </Show>
      <Show when={!props.menu || settings()}>
        <ShortcutEditor />
      </Show>
    </dialog>
  );
};

/** Owns the in-match keyboard sheet and the release-triggered menu. */
export const ShortcutOverlay = () => {
  const [panel, setPanel] = createSignal<'help' | 'menu' | null>(null);
  const hint = useHotkeyHint();
  const owner = useContext(ClassicMatchContext);
  onSettled(() => {
    const help = useHotkey('F1', () => setPanel('help'), window);
    const menu = useHotkey(
      'Escape',
      owner?.escape ?? (() => setPanel('menu')),
      window,
      'keyup'
    );
    return () => {
      help();
      menu();
    };
  });
  return (
    <>
      <Show when={hint()}>
        {(label) => (
          <kbd class="absolute right-2 top-2 bg-slate-950 px-2 text-white">
            {label()}
          </kbd>
        )}
      </Show>
      <Show when={panel()}>
        {(mode) => (
          <HotkeysProvider scope="keyboard-dialog" exclusive>
            <ShortcutDialog
              close={() => setPanel(null)}
              menu={mode() === 'menu'}
            />
          </HotkeysProvider>
        )}
      </Show>
    </>
  );
};
