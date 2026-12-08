// spec: docs/specs/ui/hud.md#motdarea
// Container of `MOTDArea`: the broadcast lines the bus carries (`motd/broadcast`, the MASE server's
// `infoInGameBroadCastList.addText`, `mase.cs:825-828`), kept for this match. Offline no server sends one.
import { MOTDArea } from '@botzin/ui/hud/motd-area';
import { ChatMarkup, MenuNotice } from '@botzin/ui/menu';
import {
  createSignal,
  For,
  onSettled,
  Show,
  untrack,
  useContext
} from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { currentBackend } from '../../engine/backends/backend.ts';
import { createBusSignal, onBusEvent } from '../bus-signals.ts';
import { menuArtRoot } from '../classic-menu/menu-assets.ts';
import { createMotd, MotdContext } from '../motd.ts';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';

/** The Classic notice in the browser's modal layer, with native link, selection and scroll behavior. */
function MotdReader(props: {
  readonly close: () => void;
  readonly lines: readonly string[];
  readonly scale: number;
  readonly trigger: HTMLButtonElement;
}) {
  let dialog!: HTMLDialogElement;
  onSettled(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector<HTMLElement>('[role="region"]')?.focus();
    const trigger = props.trigger;
    const close = props.close;
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      if (trigger.isConnected) trigger.focus();
      close();
    };
  });
  return (
    <dialog
      ref={dialog}
      aria-label={m.port_aria_broadcast()}
      aria-modal="true"
      class="pointer-events-auto fixed inset-0 m-auto h-dvh max-h-none w-dvw max-w-none overflow-hidden border-0 bg-transparent p-0 backdrop:bg-transparent"
      style={{ zoom: 'calc(1 / var(--ui-scale, 1))' }}
      onCancel={(event) => {
        event.preventDefault();
        props.close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.preventDefault();
      }}
      onKeyUp={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.close();
        }
      }}
    >
      <div
        class="absolute left-1/2 top-1/2 h-178 w-400"
        style={{
          transform: `translate(-50%, -50%) scale(${String(props.scale)})`
        }}
      >
        <MenuNotice
          artRoot={menuArtRoot(getLocale())}
          closeLabel={m.menu_close()}
          label={m.port_aria_broadcast()}
          primary={m.menu_ok()}
          onAccept={props.close}
          role="presentation"
        >
          <div
            tabindex="0"
            aria-label={m.port_aria_broadcast()}
            role="region"
            class="classic-list size-full overflow-y-auto overscroll-contain py-3 text-left font-game-body text-[14px] font-normal whitespace-pre-wrap wrap-anywhere select-text"
          >
            <For each={props.lines} keyed={false}>
              {(line) => (
                <p>
                  <ChatMarkup text={line()} />
                </p>
              )}
            </For>
          </div>
        </MenuNotice>
      </div>
    </dialog>
  );
}

/**
 * Feeds the broadcast lines from the bus's events.
 * @param props the bus
 * @param props.bus the shell's bus
 * @param props.scale fitted Classic frame scale
 * @returns the area
 */
export const MotdContainer = (props: {
  readonly bus: GameBus;
  readonly scale?: number;
}) => {
  const bus = untrack(() => props.bus);
  const inMatch = createBusSignal(bus, (state) => state.match !== null);
  const [trigger, setTrigger] = createSignal<HTMLButtonElement>();
  const motd = useContext(MotdContext) ?? createMotd();

  onBusEvent(bus, 'motd/broadcast', ({ text }) => {
    motd.append(text);
  });

  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  /** The welcome as drawn: the WebGL 2 fallback has no remastered settings to point at. */
  const welcome = () =>
    currentBackend() === 'webgl2' ? m.menu_motd_classic() : m.menu_motd();

  return (
    <>
      <MOTDArea
        lines={motd
          .lines()
          .map((line) => (line === m.menu_motd() ? welcome() : line))}
        welcome={welcome()}
        onOpen={inMatch() ? (button) => setTrigger(button) : undefined}
      />
      <Show when={inMatch() && trigger()}>
        {(opener) => (
          <HotkeysProvider scope="motd-reader" exclusive>
            <MotdReader
              lines={motd.lines()}
              scale={props.scale ?? 1}
              trigger={opener()}
              close={() => {
                setTrigger(undefined);
              }}
            />
          </HotkeysProvider>
        )}
      </Show>
    </>
  );
};
