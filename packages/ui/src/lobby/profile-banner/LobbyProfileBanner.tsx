// spec: docs/specs/ui/pre-match.md#components-and-entries
import { Button as SdkButton } from '@ui-sdk/solid/button';
import { For, omit, Show, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { LobbyPartyMember, LobbyPlayerProfile } from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import {
  lobbyProfileBannerParts,
  lobbyProfileBannerRecipe
} from './profile-banner.recipe.ts';

/** Props of `LobbyProfileBanner`. */
export type LobbyProfileBannerProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** Disables the invite action (e.g. while party is full). */
    readonly inviteDisabled?: boolean;
    /** Leaves the current party; renders a Leave Party button when in a multi-member party. */
    readonly onLeaveParty?: () => void;
    /** Opens the bot customization dialog. */
    readonly onOpenCustomization?: () => void;
    /** Opens the party invite dialog. */
    readonly onOpenInvite?: () => void;
    /** Optional current party members displayed above the banner. */
    readonly party?: readonly LobbyPartyMember[];
    /** Local player's nickname, points, and world rank. */
    readonly profile: LobbyPlayerProfile;
  };

/**
 * Lower-left player profile banner (nickname, points, world rank) that opens bot customization, paired with a party
 * invite trigger.
 * @param props the profile banner props
 * @returns the banner container
 */
export function LobbyProfileBanner(props: LobbyProfileBannerProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'inviteDisabled',
    'onLeaveParty',
    'onOpenCustomization',
    'onOpenInvite',
    'party',
    'preset',
    'profile',
    'theme'
  );

  /** Short badge text for the rank square. */
  const rankBadgeText = () => {
    const rank = props.profile.worldRank;
    if (rank === null) return '--';
    return resolveText(messages, 'port_lobby_rank', { rank: String(rank) });
  };

  /** Full localized rank detail line. */
  const rankDetailText = () => {
    const rank = props.profile.worldRank;
    if (rank === null) {
      return resolveText(messages, 'port_lobby_unranked', {});
    }
    const total = props.profile.rankTotal;
    if (total !== undefined && total !== null) {
      return resolveText(messages, 'port_lobby_rank_of', {
        rank: String(rank),
        total: String(total)
      });
    }
    return resolveText(messages, 'port_lobby_rank', { rank: String(rank) });
  };

  return (
    <div
      {...rest}
      class={lobbyProfileBannerRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <div class={lobbyProfileBannerParts.stack}>
        <Show when={(props.party?.length ?? 0) > 0}>
          <div class={lobbyProfileBannerParts.partyRow}>
            <div
              aria-label={resolveText(messages, 'port_lobby_party', {})}
              class={lobbyProfileBannerParts.partyRow}
              role="list"
            >
              <For each={props.party ?? []}>
                {(member) => (
                  <span
                    class={lobbyProfileBannerParts.partyChip}
                    role="listitem"
                  >
                    <span>{member.nickname}</span>
                    <Show when={member.isLeader}>
                      <svg
                        aria-hidden="true"
                        class="h-3 w-3 text-game-charge-low"
                        fill="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2Z" />
                      </svg>
                    </Show>
                  </span>
                )}
              </For>
            </div>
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
        </Show>

        <div class="flex flex-wrap items-center gap-2">
          <SdkButton
            class={lobbyProfileBannerParts.plate}
            onClick={() => props.onOpenCustomization?.()}
          >
            <div class="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                class={lobbyProfileBannerParts.rankBadge}
              >
                {rankBadgeText()}
              </span>
              <div class="flex min-w-0 flex-col">
                <span class={lobbyProfileBannerParts.nickname}>
                  {props.profile.nickname}
                </span>
                <span class={lobbyProfileBannerParts.meta}>
                  <span>
                    {resolveText(messages, 'port_lobby_points', {
                      points: String(props.profile.points)
                    })}
                  </span>
                  <span>{rankDetailText()}</span>
                </span>
              </div>
            </div>
            <span class={lobbyProfileBannerParts.actionHint}>
              {resolveText(messages, 'port_lobby_customize', {})}
            </span>
          </SdkButton>

          <SdkButton
            class={lobbyProfileBannerParts.inviteButton}
            disabled={props.inviteDisabled}
            onClick={() => props.onOpenInvite?.()}
          >
            <svg
              aria-hidden="true"
              class="h-4 w-4"
              fill="none"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              viewBox="0 0 24 24"
            >
              <path d="M5 12h14" />
              <path d="M12 5v14" />
            </svg>
            <span>{resolveText(messages, 'port_lobby_invite', {})}</span>
          </SdkButton>
        </div>
      </div>
    </div>
  );
}
