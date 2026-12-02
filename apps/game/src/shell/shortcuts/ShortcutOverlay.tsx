// spec: docs/specs/ui/hud.md#keyboard-shortcuts
// script:base/client/ui/helpList.gui:88-125 and default.bind.cs:629 (Escape release).
import { Button } from '@botzin/ui/button';
import { MenuNotice } from '@botzin/ui/menu';
import { getHotkeyManager } from '@tanstack/hotkeys';
import { createSignal, onSettled, Show, untrack, useContext } from 'solid-js';

import type { MenuData } from '../classic-menu/model.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import {
  type BenchmarkResult,
  BenchmarkResultsOverlay
} from '../classic-menu/GraphicsBenchmark.tsx';
import { ClassicMatchContext } from '../classic-menu/match-context.ts';
import { loadMenu } from '../classic-menu/model.ts';
import { useHotkey } from './bindings.ts';
import { DirectMatchMenu } from './DirectMatchMenu.tsx';
import { HotkeysProvider } from './HotkeysProvider.tsx';
import { ShortcutEditor } from './ShortcutEditor.tsx';
import { ShortcutHelp } from './ShortcutHelp.tsx';
import { ShortcutHint } from './ShortcutHint.tsx';

/** Native modality isolates gameplay input. Its contents fit the same 800 × 600 frame as Classic. */
function ShortcutDialog(props: {
  readonly close: () => void;
  readonly data: MenuData | undefined;
  readonly failed: boolean;
  readonly menu: boolean;
  readonly onResults: (result: BenchmarkResult) => void;
  readonly scale: number;
  readonly spectator: boolean;
}) {
  const [editing, setEditing] = createSignal(false);
  let dialog!: HTMLDialogElement;
  let childHandledEscape = false;
  onSettled(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    const dismiss = props.close;
    /** The inner message box consumes Escape on press; reserve its matching release. */
    const capture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.repeat || (props.menu && !props.data)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      childHandledEscape =
        event.target instanceof Element &&
        (Boolean(event.target.closest('.classic-notice')) ||
          Boolean(dialog.querySelector('[data-editing]')));
    };
    dialog.addEventListener('keydown', capture, true);
    const manager = getHotkeyManager();
    // Registered on the dialog: TanStack yields Escape to an open native modal for a document-level hotkey, so a
    // `document` registration never sees the press and the sheet (and its exclusive scope) stayed open.
    const close = manager.register(
      'Escape',
      () => {
        if (!childHandledEscape) dismiss();
        childHandledEscape = false;
      },
      { eventType: 'keyup', scope: 'keyboard-dialog', target: dialog }
    );
    /** The browser may close the modal itself (`cancel` is not cancelable without a new user activation); follow it. */
    const closed = () => {
      dismiss();
    };
    dialog.addEventListener('close', closed);
    const toggle = useHotkey(
      'F1',
      dismiss,
      window,
      'keydown',
      'keyboard-dialog'
    );
    const top = useHotkey(
      'sheetTop',
      () => {
        dialog.querySelector('[data-shortcut-scroll]')?.scrollTo({ top: 0 });
      },
      document
    );
    return () => {
      dialog.removeEventListener('keydown', capture, true);
      dialog.removeEventListener('close', closed);
      top();
      close.unregister();
      toggle();
    };
  });
  return (
    <dialog
      ref={dialog}
      aria-label={props.menu ? m.MsgGameHelpOptions() : m.MsgGameHelpTitle()}
      aria-modal="true"
      data-match-menu={props.menu ? '' : undefined}
      onCancel={(event) => {
        event.preventDefault();
      }}
      style={{ zoom: 'calc(1 / var(--ui-scale, 1))' }}
      class="pointer-events-auto fixed inset-0 m-auto h-dvh max-h-none w-dvw max-w-none overflow-hidden border-0 bg-transparent p-0 text-game-fg-default backdrop:bg-transparent data-match-menu:backdrop:bg-game-bg-scrim/35"
    >
      <div
        class="absolute top-1/2 left-1/2 h-600 w-800 origin-center"
        style={{
          transform: `translate(-50%, -50%) scale(${String(props.scale)})`
        }}
      >
        <Show
          when={props.menu}
          fallback={
            <Show
              when={editing()}
              fallback={
                <div class="absolute right-0 top-39">
                  <ShortcutHelp
                    onClose={props.close}
                    onEdit={() => setEditing(true)}
                  />
                </div>
              }
            >
              <section
                aria-label={m.port_shortcut_edit_keys()}
                class="absolute right-0 top-39 grid w-360 max-h-515 grid-rows-[auto_minmax(0,1fr)] border border-game-frame-line bg-game-bg-backdrop-deep text-game-fg-inverse"
              >
                <header class="flex items-center justify-between border-b border-game-frame-line px-6 py-4 font-game-heading text-[13px] font-bold text-game-fg-chat">
                  {m.port_shortcut_edit_keys()}
                  <Button size="sm" onClick={() => setEditing(false)}>
                    {m.menu_back()}
                  </Button>
                </header>
                <div
                  data-shortcut-scroll=""
                  class="min-h-0 overflow-y-auto overscroll-contain p-5"
                >
                  <ShortcutEditor tone="hud" />
                </div>
              </section>
            </Show>
          }
        >
          <Show
            when={props.data}
            fallback={
              <MenuNotice
                label={
                  props.failed ? m.menu_unavailable() : m.port_status_loading()
                }
                primary={m.menu_cancel()}
                onAccept={props.close}
                closeLabel={m.menu_close()}
              />
            }
          >
            {(data) => (
              <DirectMatchMenu
                spectator={props.spectator}
                data={data()}
                close={props.close}
                onResults={props.onResults}
              />
            )}
          </Show>
        </Show>
      </div>
    </dialog>
  );
}

/**
 * Owns the in-match help and delegates room departures to the player's room session. A live spectator's overlay
 * (`spectator`) has the Escape match menu only: no keyboard hint and no `F1` help (it lists player controls).
 */
export const ShortcutOverlay = (props: {
  readonly scale: number;
  readonly spectator?: boolean;
}) => {
  const [panel, setPanel] = createSignal<'help' | 'menu' | null>(null);
  const [data, setData] = createSignal<MenuData>();
  const [failed, setFailed] = createSignal(false);
  const [benchmark, setBenchmark] = createSignal<BenchmarkResult>();
  const owner = useContext(ClassicMatchContext);
  let pending = false;
  /** Direct URLs only need Classic's menu resources when the player opens Escape. */
  const openMenu = async () => {
    setPanel('menu');
    if (pending || data()) return;
    pending = true;
    setFailed(false);
    try {
      setData(await loadMenu(getLocale()));
    } catch {
      setFailed(true);
    } finally {
      pending = false;
    }
  };
  onSettled(() => {
    const help = untrack(() => props.spectator)
      ? () => undefined
      : useHotkey('F1', () => setPanel('help'), window);
    const menu = useHotkey(
      'Escape',
      owner?.escape ??
        (() => {
          void openMenu();
        }),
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
      <Show when={!panel() && props.spectator !== true}>
        <ShortcutHint />
      </Show>
      <Show when={panel()}>
        {(mode) => (
          <HotkeysProvider scope="keyboard-dialog" exclusive>
            <ShortcutDialog
              spectator={props.spectator === true}
              close={() => setPanel(null)}
              menu={mode() === 'menu'}
              data={data()}
              onResults={setBenchmark}
              failed={failed()}
              scale={props.scale}
            />
          </HotkeysProvider>
        )}
      </Show>
      <Show when={benchmark()}>
        {(result) => (
          <HotkeysProvider scope="benchmark-results" exclusive>
            <BenchmarkResultsOverlay
              result={result()}
              onBack={() => {
                setBenchmark(undefined);
              }}
            />
          </HotkeysProvider>
        )}
      </Show>
    </>
  );
};
