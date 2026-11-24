// spec: docs/specs/ui/pre-match.md#layout
import { Button } from '@ui-sdk/solid/button';
import { Show, useContext } from 'solid-js';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { lobbySettingsDrawerParts } from './settings-drawer.recipe.ts';

/** Opens settings from the active lobby surface. */
export function LobbySettingsButton(props: {
  readonly class?: string;
  readonly compact?: boolean;
  readonly onOpen?: () => void;
}) {
  const messages = useContext(MessagesContext);

  return (
    <Show when={props.onOpen}>
      <Button
        aria-haspopup="dialog"
        class={props.class ?? lobbySettingsDrawerParts.dialogTrigger}
        onClick={(event) => {
          event.currentTarget.focus();
          props.onOpen?.();
        }}
      >
        <svg
          aria-hidden="true"
          class="size-4 shrink-0"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          viewBox="0 0 24 24"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z" />
        </svg>
        <span class={props.compact ? 'max-sm:sr-only' : undefined}>
          {resolveText(messages, 'port_lobby_settings', {})}
        </span>
      </Button>
    </Show>
  );
}
