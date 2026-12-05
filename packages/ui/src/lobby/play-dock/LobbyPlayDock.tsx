// spec: docs/specs/ui/pre-match.md#components-and-entries
import { Button as SdkButton } from '@ui-sdk/solid/button';
import { For, omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type {
  LobbyMatchMode,
  LobbyQueueState,
  LobbyQueueStatus
} from '../types.ts';

import {
  MessagesContext,
  resolveText,
  type UiMessageKey
} from '../../lib/messages.ts';
import { lobbyPlayDockParts, lobbyPlayDockRecipe } from './play-dock.recipe.ts';

/** Props of `LobbyPlayDock`. */
export type LobbyPlayDockProps = Omit<ElementProps<'section'>, 'children'> &
  PresetThemeProps & {
    /** Disables Find Match even when modes are selected (e.g. non-leader party member). */
    readonly findMatchDisabled?: boolean;
    /** Cancels an active matchmaking search. */
    readonly onCancelMatch?: () => void;
    /** Starts matchmaking for the selected modes. */
    readonly onFindMatch?: () => void;
    /** Opens the Match Modes dialog. */
    readonly onOpenModes?: () => void;
    /** Live queue status controlled by the parent container. */
    readonly queue: LobbyQueueStatus;
    /** Currently selected matchmaking modes (`1x1`, `2x2`, `3x3`). */
    readonly selectedModes: readonly LobbyMatchMode[];
  };

const MODE_KEYS: Record<LobbyMatchMode, UiMessageKey> = {
  '1x1': 'port_lobby_mode_1x1',
  '2x2': 'port_lobby_mode_2x2',
  '3x3': 'port_lobby_mode_3x3'
};

const QUEUE_STATE_KEYS: Record<
  Exclude<LobbyQueueState, 'idle'>,
  UiMessageKey
> = {
  connecting: 'port_lobby_queue_connecting',
  'match-found': 'port_lobby_queue_match_found',
  searching: 'port_lobby_queue_searching'
};

/**
 * Formats whole elapsed queue seconds as `M:SS`.
 * @param seconds elapsed seconds
 * @returns formatted timer text
 */
const formatElapsed = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins)}:${String(secs).padStart(2, '0')}`;
};

/**
 * Lower-right matchmaking dock showing selected modes, live queue status, and the Find Match / Cancel action.
 * @param props the play dock props
 * @returns the dock section element
 */
export function LobbyPlayDock(props: LobbyPlayDockProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'findMatchDisabled',
    'onCancelMatch',
    'onFindMatch',
    'onOpenModes',
    'preset',
    'queue',
    'selectedModes',
    'theme'
  );

  /** Whether a matchmaking search or match handoff is active. */
  const isQueued = () => props.queue.state !== 'idle';
  /** Whether Find Match can be pressed right now. */
  const canStart = () =>
    props.selectedModes.length > 0 && props.findMatchDisabled !== true;

  /** Localized headline for the active queue state. */
  const queueHeadline = () => {
    const state = props.queue.state;
    if (state === 'idle') return '';
    return resolveText(messages, QUEUE_STATE_KEYS[state], {});
  };

  return (
    <section
      {...rest}
      aria-label={resolveText(messages, 'port_lobby_modes', {})}
      class={lobbyPlayDockRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <SdkButton
        class={lobbyPlayDockParts.modeRow}
        disabled={isQueued()}
        onClick={() => props.onOpenModes?.()}
      >
        <div class="flex min-w-0 flex-wrap items-center gap-1.5">
          <Show
            fallback={
              <span class="text-game-fg-chat typo-menu-value uppercase">
                {resolveText(messages, 'port_lobby_modes_none', {})}
              </span>
            }
            when={props.selectedModes.length > 0}
          >
            <For each={props.selectedModes}>
              {(mode) => (
                <span class={lobbyPlayDockParts.modeChip}>
                  {resolveText(messages, MODE_KEYS[mode], {})}
                </span>
              )}
            </For>
          </Show>
        </div>
        <span class="shrink-0 text-game-fg-chat typo-hud-label uppercase">
          {resolveText(messages, 'port_lobby_modes', {})}
        </span>
      </SdkButton>

      <Show when={isQueued() || props.queue.statusText}>
        <div
          aria-live="polite"
          class={lobbyPlayDockParts.queuePanel}
          role="status"
        >
          <Show when={isQueued()}>
            <div class={lobbyPlayDockParts.queueHeader}>
              <span class={lobbyPlayDockParts.queueState}>
                {queueHeadline()}
              </span>
              <Show when={props.queue.elapsedSeconds !== undefined}>
                <span class={lobbyPlayDockParts.queueTimer}>
                  {formatElapsed(props.queue.elapsedSeconds ?? 0)}
                </span>
              </Show>
            </div>
          </Show>
          <Show when={props.queue.statusText !== undefined}>
            <Show
              fallback={
                <span class={lobbyPlayDockParts.queueDetail}>
                  {props.queue.statusText}
                </span>
              }
              when={props.queue.statusHref}
            >
              {(href) => (
                <a class={lobbyPlayDockParts.queueLink} href={href()}>
                  {props.queue.statusText}
                </a>
              )}
            </Show>
          </Show>
          <Show when={props.queue.region !== undefined}>
            <span class="text-game-fg-inverse/80 typo-hud-label">
              {props.queue.region}
            </span>
          </Show>
        </div>
      </Show>

      <Show
        fallback={
          <SdkButton
            class={lobbyPlayDockParts.findCta}
            disabled={!canStart()}
            onClick={() => props.onFindMatch?.()}
          >
            <svg
              aria-hidden="true"
              class="h-4 w-4"
              fill="currentColor"
              viewBox="0 0 24 24"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>{resolveText(messages, 'port_lobby_find_match', {})}</span>
          </SdkButton>
        }
        when={isQueued()}
      >
        <SdkButton
          class={lobbyPlayDockParts.cancelCta}
          disabled={props.queue.state === 'connecting'}
          onClick={() => props.onCancelMatch?.()}
        >
          {resolveText(messages, 'port_lobby_cancel_match', {})}
        </SdkButton>
      </Show>
    </section>
  );
}
