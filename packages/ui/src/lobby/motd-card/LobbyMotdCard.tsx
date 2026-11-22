// spec: docs/specs/ui/pre-match.md#components-and-entries
import { Button as SdkButton } from '@ui-sdk/solid/button';
import { omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { LobbyMotd } from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { lobbyMotdCardParts, lobbyMotdCardRecipe } from './motd-card.recipe.ts';

/** Props of `LobbyMotdCard`. */
export type LobbyMotdCardProps = Omit<ElementProps<'section'>, 'children'> &
  PresetThemeProps & {
    /** Optional bulletin content; renders nothing when `null` or `undefined`. */
    readonly motd?: LobbyMotd | null;
    /** Optional dismiss callback; renders a close button when provided. */
    readonly onDismiss?: () => void;
  };

/**
 * Optional upper-left MOTD bulletin over the transparent WebGPU lobby scene.
 * @param props the MOTD card props
 * @returns the section element, or nothing when `motd` is absent
 */
export function LobbyMotdCard(props: LobbyMotdCardProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(props, 'class', 'motd', 'onDismiss', 'preset', 'theme');

  return (
    <Show when={props.motd}>
      {(motd) => {
        /** Resolved heading text for the notice. */
        const heading = () =>
          motd().title ?? resolveText(messages, 'port_lobby_motd_title', {});
        return (
          <section
            {...rest}
            aria-label={heading()}
            class={lobbyMotdCardRecipe({
              class: props.class,
              preset: props.preset,
              theme: props.theme
            })}
            data-game-preset={props.preset}
            data-game-theme={props.theme}
          >
            <div class={lobbyMotdCardParts.header}>
              <span class={lobbyMotdCardParts.title}>{heading()}</span>
              <Show when={props.onDismiss !== undefined}>
                <SdkButton
                  aria-label={resolveText(
                    messages,
                    'port_lobby_motd_dismiss',
                    {}
                  )}
                  class={lobbyMotdCardParts.dismiss}
                  onClick={() => props.onDismiss?.()}
                >
                  <svg
                    aria-hidden="true"
                    class="h-3.5 w-3.5"
                    fill="none"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    viewBox="0 0 24 24"
                  >
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </SdkButton>
              </Show>
            </div>
            <p class={lobbyMotdCardParts.body}>{motd().body}</p>
          </section>
        );
      }}
    </Show>
  );
}
