// spec: docs/specs/ui/pre-match.md#components-and-entries
import type { ComponentProps, JSX } from '@solidjs/web';

import { Button as SdkButton } from '@ui-sdk/solid/button';
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@ui-sdk/solid/dialog';
import { Field, FieldLabel } from '@ui-sdk/solid/field';
import { Input as SdkInput } from '@ui-sdk/solid/input';
import { createSignal, For, omit, Show, useContext } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { LobbyOnlinePlayer, LobbyPartyMember } from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { LobbySettingsButton } from '../settings-drawer/LobbySettingsButton.tsx';
import {
  lobbyInviteDialogParts,
  lobbyInviteDialogRecipe
} from './invite-dialog.recipe.ts';

/** Props of `LobbyInviteDialog`. */
export type LobbyInviteDialogProps = Omit<
  ComponentProps<typeof DialogContent>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Called when submitting a nickname to invite. */
    readonly onInviteByNickname?: (nickname: string) => void;
    /** Called when clicking Invite on an online player row. */
    readonly onInvitePlayer?: (playerId: string) => void;
    /** Called when leaving the current party. */
    readonly onLeaveParty?: () => void;
    /** Live list of online players from the presence backend. */
    readonly onlinePlayers: readonly LobbyOnlinePlayer[];
    /** Called when the dialog opens or closes. */
    readonly onOpenChange?: (open: boolean) => void;
    /** Opens settings over this dialog. */
    readonly onOpenSettings?: () => void;
    /** Whether the dialog is open. */
    readonly open: boolean;
    /** Optional current party members. */
    readonly party?: readonly LobbyPartyMember[];
    /** Nested settings drawer, supplied by the lobby overlay. */
    readonly settingsDrawer?: JSX.Element;
  };

/**
 * Controlled dialog to invite players to the party by nickname or from the live online player list.
 * @param props the invite dialog props
 * @returns the ui-sdk Dialog subtree
 */
export function LobbyInviteDialog(props: LobbyInviteDialogProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'onInviteByNickname',
    'onInvitePlayer',
    'onLeaveParty',
    'onOpenChange',
    'onOpenSettings',
    'onlinePlayers',
    'open',
    'party',
    'preset',
    'settingsDrawer',
    'theme'
  );

  const [nickname, setNickname] = createSignal('');

  /** Submits a typed nickname invite and clears the input. */
  const submitNickname = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = nickname().trim();
    if (trimmed.length === 0) return;
    props.onInviteByNickname?.(trimmed);
    setNickname('');
  };

  /** Localized presence label for an online player row. */
  const statusText = (player: LobbyOnlinePlayer): string => {
    if (player.invited === true) {
      return resolveText(messages, 'port_lobby_invite_sent', {});
    }
    if (player.status === 'in-match') {
      return resolveText(messages, 'port_lobby_invite_in_match', {});
    }
    if (player.status === 'in-party') {
      return resolveText(messages, 'port_lobby_invite_in_party', {});
    }
    return resolveText(messages, 'port_lobby_invite_online', {});
  };

  return (
    <Dialog
      onOpenChange={(next) => props.onOpenChange?.(next)}
      open={props.open}
    >
      <DialogBackdrop class={lobbyInviteDialogParts.backdrop} />
      <DialogContent
        {...rest}
        class={lobbyInviteDialogRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      >
        <div class={lobbyInviteDialogParts.header}>
          <DialogTitle class={lobbyInviteDialogParts.title}>
            {resolveText(messages, 'port_lobby_invite_title', {})}
          </DialogTitle>
          <div class="flex shrink-0 items-center gap-2">
            <LobbySettingsButton compact onOpen={props.onOpenSettings} />
            <DialogClose
              aria-label={resolveText(messages, 'port_lobby_close', {})}
              class={lobbyInviteDialogParts.close}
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
            </DialogClose>
          </div>
        </div>

        <div class={lobbyInviteDialogParts.body}>
          <DialogDescription class={lobbyInviteDialogParts.description}>
            {resolveText(messages, 'port_lobby_invite_description', {})}
          </DialogDescription>

          <form class="flex flex-col gap-2" onSubmit={submitNickname}>
            <Field class="flex flex-col gap-1.5">
              <FieldLabel class={lobbyInviteDialogParts.label}>
                {resolveText(messages, 'port_lobby_invite_nickname_label', {})}
              </FieldLabel>
              <div class="flex items-center gap-2">
                <SdkInput
                  class={lobbyInviteDialogParts.input}
                  onValueChange={setNickname}
                  placeholder={resolveText(
                    messages,
                    'port_lobby_invite_nickname_placeholder',
                    {}
                  )}
                  value={nickname()}
                />
                <SdkButton
                  class={lobbyInviteDialogParts.sendButton}
                  disabled={nickname().trim().length === 0}
                  type="submit"
                >
                  {resolveText(messages, 'port_lobby_invite_send', {})}
                </SdkButton>
              </div>
            </Field>
          </form>

          <Show when={(props.party?.length ?? 0) > 0}>
            <section class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class={lobbyInviteDialogParts.label}>
                  {resolveText(messages, 'port_lobby_party', {})}
                </span>
                <Show
                  when={
                    props.onLeaveParty !== undefined &&
                    (props.party?.length ?? 0) > 1
                  }
                >
                  <SdkButton
                    class="inline-flex h-6 items-center rounded-game-panel border border-game-frame-line bg-game-bg-scrim px-2 text-game-team-1 typo-hud-label uppercase transition-[transform,opacity] duration-150 ease-pui-out-quint hover:border-game-team-1 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-game-charge-low motion-reduce:transition-none"
                    onClick={() => props.onLeaveParty?.()}
                  >
                    {resolveText(messages, 'port_lobby_party_leave', {})}
                  </SdkButton>
                </Show>
              </div>
              <div class="flex flex-col gap-1.5" role="list">
                <For each={props.party ?? []}>
                  {(member) => (
                    <div class={lobbyInviteDialogParts.row} role="listitem">
                      <span class="typo-heading">{member.nickname}</span>
                      <Show when={member.isLeader}>
                        <span class="text-game-charge-low typo-hud-label uppercase">
                          {resolveText(messages, 'port_lobby_party_leader', {})}
                        </span>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </section>
          </Show>

          <section class="flex flex-col gap-1.5">
            <span class={lobbyInviteDialogParts.label}>
              {resolveText(messages, 'port_lobby_invite_online', {})}
            </span>
            <Show
              fallback={
                <p class={lobbyInviteDialogParts.empty}>
                  {resolveText(messages, 'port_lobby_invite_empty', {})}
                </p>
              }
              when={props.onlinePlayers.length > 0}
            >
              <div class="flex flex-col gap-1.5" role="list">
                <For each={props.onlinePlayers}>
                  {(player) => {
                    /** Whether this player can currently be invited. */
                    const invitable = () =>
                      player.status === 'online' && player.invited !== true;
                    return (
                      <div class={lobbyInviteDialogParts.row} role="listitem">
                        <div class="flex min-w-0 flex-col">
                          <span class="truncate typo-heading">
                            {player.nickname}
                          </span>
                          <span class={lobbyInviteDialogParts.statusTag}>
                            {statusText(player)}
                          </span>
                        </div>
                        <SdkButton
                          class={lobbyInviteDialogParts.inviteRowButton}
                          disabled={!invitable()}
                          onClick={() => props.onInvitePlayer?.(player.id)}
                        >
                          {player.invited === true
                            ? resolveText(
                                messages,
                                'port_lobby_invite_sent',
                                {}
                              )
                            : resolveText(messages, 'port_lobby_invite', {})}
                        </SdkButton>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </section>
        </div>
        {props.settingsDrawer}
      </DialogContent>
    </Dialog>
  );
}
