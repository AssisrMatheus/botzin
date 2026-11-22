// spec: docs/specs/ui/pre-match.md#components-and-entries
import { Button as SdkButton } from '@ui-sdk/solid/button';
import { For, omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { LobbyIncomingInvite } from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import {
  lobbyInviteBannerParts,
  lobbyInviteBannerRecipe
} from './invite-banner.recipe.ts';

/** Props of `LobbyInviteBanner`. */
export type LobbyInviteBannerProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** Pending incoming party invites; renders nothing when empty. */
    readonly invites: readonly LobbyIncomingInvite[];
    /** Called when the player accepts an invite. */
    readonly onAccept?: (inviteId: string) => void;
    /** Called when the player declines an invite. */
    readonly onDecline?: (inviteId: string) => void;
  };

/**
 * Incoming party invite banner stack with Accept and Decline actions.
 * @param props the invite banner props
 * @returns the live region container, or nothing when `invites` is empty
 */
export function LobbyInviteBanner(props: LobbyInviteBannerProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'invites',
    'onAccept',
    'onDecline',
    'preset',
    'theme'
  );

  return (
    <Show when={props.invites.length > 0}>
      <div
        {...rest}
        aria-label={resolveText(
          messages,
          'port_lobby_incoming_invite_title',
          {}
        )}
        aria-live="polite"
        class={lobbyInviteBannerRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
        role="region"
      >
        <For each={props.invites}>
          {(invite) => (
            <article class={lobbyInviteBannerParts.card}>
              <div class={lobbyInviteBannerParts.header}>
                <span class={lobbyInviteBannerParts.title}>
                  {resolveText(
                    messages,
                    'port_lobby_incoming_invite_title',
                    {}
                  )}
                </span>
                <Show when={invite.modeLabel !== undefined}>
                  <span class={lobbyInviteBannerParts.meta}>
                    {invite.modeLabel}
                  </span>
                </Show>
              </div>
              <div class={lobbyInviteBannerParts.body}>
                <p class={lobbyInviteBannerParts.text}>
                  {resolveText(messages, 'port_lobby_incoming_invite_from', {
                    nickname: invite.fromNickname
                  })}
                </p>
                <Show
                  when={
                    invite.partySize !== undefined &&
                    invite.maxPartySize !== undefined
                  }
                >
                  <span class={lobbyInviteBannerParts.meta}>
                    {`${String(invite.partySize ?? 0)}/${String(invite.maxPartySize ?? 0)}`}
                  </span>
                </Show>
              </div>
              <div class={lobbyInviteBannerParts.actions}>
                <SdkButton
                  class={lobbyInviteBannerParts.accept}
                  onClick={() => props.onAccept?.(invite.id)}
                >
                  {resolveText(messages, 'port_lobby_accept', {})}
                </SdkButton>
                <SdkButton
                  class={lobbyInviteBannerParts.decline}
                  onClick={() => props.onDecline?.(invite.id)}
                >
                  {resolveText(messages, 'port_lobby_decline', {})}
                </SdkButton>
              </div>
            </article>
          )}
        </For>
      </div>
    </Show>
  );
}
