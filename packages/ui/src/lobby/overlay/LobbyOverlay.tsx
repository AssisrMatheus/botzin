// spec: docs/specs/ui/pre-match.md#layout
import { Button as SdkButton } from '@ui-sdk/solid/button';
import { omit, useContext } from 'solid-js';

import type { ElementProps } from '../../lib/props.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type {
  LobbyCustomizationOption,
  LobbyCustomizationValue,
  LobbyDialogKind,
  LobbyGraphicsQuality,
  LobbyIncomingInvite,
  LobbyMapOption,
  LobbyMatchMode,
  LobbyModeTab,
  LobbyMotd,
  LobbyOnlinePlayer,
  LobbyPartyMember,
  LobbyPlayerProfile,
  LobbyPrivateRoomState,
  LobbyQueueStatus,
  LobbySettingsValue
} from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { LobbyCustomizationDialog } from '../customization-dialog/LobbyCustomizationDialog.tsx';
import { LobbyInviteBanner } from '../invite-banner/LobbyInviteBanner.tsx';
import { LobbyInviteDialog } from '../invite-dialog/LobbyInviteDialog.tsx';
import { LobbyModeDialog } from '../mode-dialog/LobbyModeDialog.tsx';
import { LobbyMotdCard } from '../motd-card/LobbyMotdCard.tsx';
import { LobbyPlayDock } from '../play-dock/LobbyPlayDock.tsx';
import { LobbyProfileBanner } from '../profile-banner/LobbyProfileBanner.tsx';
import { LobbySettingsDrawer } from '../settings-drawer/LobbySettingsDrawer.tsx';
import { lobbyOverlayParts, lobbyOverlayRecipe } from './overlay.recipe.ts';

/** Props of `LobbyOverlay`: every piece of lobby state and every action callback controlled by the parent container. */
export type LobbyOverlayProps = Omit<ElementProps<'div'>, 'children'> &
  PresetThemeProps & {
    /** Currently open modal dialog, or `null` for none. */
    readonly activeDialog: LobbyDialogKind;
    /** Active tab inside the Match Modes dialog. */
    readonly activeModeTab?: LobbyModeTab;
    /** Available bots for customization. */
    readonly bots: readonly LobbyCustomizationOption[];
    /** Current bot, idle, and optional weapon customization. */
    readonly customization: LobbyCustomizationValue;
    /** Disables Find Match even when modes are selected. */
    readonly findMatchDisabled?: boolean;
    /** Available idle poses for customization. */
    readonly idles: readonly LobbyCustomizationOption[];
    /** Pending incoming party invites. */
    readonly incomingInvites: readonly LobbyIncomingInvite[];
    /** Disables opening the invite dialog (e.g. full party). */
    readonly inviteDisabled?: boolean;
    /** Available maps for the Map Veto tab. */
    readonly maps: readonly LobbyMapOption[];
    /** Maximum number of map vetoes allowed. */
    readonly maxVetoes: number;
    /** Optional upper-left MOTD bulletin. */
    readonly motd?: LobbyMotd | null;
    /** Called when the player accepts an incoming invite. */
    readonly onAcceptInvite?: (inviteId: string) => void;
    /** Called when opening or closing a modal dialog. */
    readonly onActiveDialogChange?: (dialog: LobbyDialogKind) => void;
    /** Called when switching tabs inside the Match Modes dialog. */
    readonly onActiveModeTabChange?: (tab: LobbyModeTab) => void;
    /** Called when cancelling an active matchmaking search or closing a waiting private room. */
    readonly onCancelMatch?: () => void;
    /** Called when creating a private room with the selected size and map id. */
    readonly onCreatePrivateRoom?: (size: LobbyMatchMode, map: string) => void;
    /** Called when bot/idle/weapon customization changes. */
    readonly onCustomizationChange?: (next: LobbyCustomizationValue) => void;
    /** Called when the player declines an incoming invite. */
    readonly onDeclineInvite?: (inviteId: string) => void;
    /** Optional callback when dismissing the MOTD card. */
    readonly onDismissMotd?: () => void;
    /** Called when starting matchmaking. */
    readonly onFindMatch?: () => void;
    /** Called when graphics quality changes in settings. */
    readonly onGraphicsQualityChange?: (quality: LobbyGraphicsQuality) => void;
    /** Called when inviting a player by nickname. */
    readonly onInviteByNickname?: (nickname: string) => void;
    /** Called when inviting an online player from the list. */
    readonly onInvitePlayer?: (playerId: string) => void;
    /** Called when joining a private room by code. */
    readonly onJoinPrivateRoom?: (code: string) => void;
    /** Called when leaving the current party. */
    readonly onLeaveParty?: () => void;
    /** Live online player list for the invite dialog. */
    readonly onlinePlayers: readonly LobbyOnlinePlayer[];
    /** Called when master volume changes in settings (0–100). */
    readonly onMasterVolumeChange?: (volume: number) => void;
    /** Called when music volume changes in settings (0–100). */
    readonly onMusicVolumeChange?: (volume: number) => void;
    /** Called when the player edits their nickname in customization. */
    readonly onNicknameChange?: (nickname: string) => void;
    /** Called when launching local practice from the Private tab. */
    readonly onPlayLocal?: () => void;
    /** Called when post-processing switch changes in settings. */
    readonly onPostProcessingChange?: (enabled: boolean) => void;
    /** Called when selected matchmaking modes change. */
    readonly onSelectedModesChange?: (modes: readonly LobbyMatchMode[]) => void;
    /** Called when opening or closing the right-hand settings drawer. */
    readonly onSettingsOpenChange?: (open: boolean) => void;
    /** Called when sound effects volume changes in settings (0–100). */
    readonly onSfxVolumeChange?: (volume: number) => void;
    /** Called when shadows switch changes in settings. */
    readonly onShadowsChange?: (enabled: boolean) => void;
    /** Called when toggling a map veto. */
    readonly onToggleMapVeto?: (mapId: string) => void;
    /** Optional current party members. */
    readonly party?: readonly LobbyPartyMember[];
    /** Disables private-room creation and joining when online play is unavailable. */
    readonly privateDisabled?: boolean;
    /** Optional private room state. */
    readonly privateRoom?: LobbyPrivateRoomState;
    /** Local player's profile (nickname, points, world rank). */
    readonly profile: LobbyPlayerProfile;
    /** Live matchmaking queue status. */
    readonly queue: LobbyQueueStatus;
    /** Currently selected matchmaking modes (`1x1`, `2x2`, `3x3`). */
    readonly selectedModes: readonly LobbyMatchMode[];
    /** Controlled graphics and volume settings values. */
    readonly settings: LobbySettingsValue;
    /** Whether the right-sliding settings drawer is open. */
    readonly settingsOpen: boolean;
    /** Currently vetoed map IDs. */
    readonly vetoedMapIds: readonly string[];
    /** Optional showcase weapons for customization. */
    readonly weapons?: readonly LobbyCustomizationOption[];
  };

/**
 * Full pure pre-match lobby landing overlay placed transparently over the async WebGPU 3D lineup.
 * @param props the controlled lobby overlay props
 * @returns the overlay landmark with corner controls, dialogs, and right-sliding settings drawer
 */
export function LobbyOverlay(props: LobbyOverlayProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'activeDialog',
    'activeModeTab',
    'bots',
    'class',
    'customization',
    'findMatchDisabled',
    'idles',
    'incomingInvites',
    'inviteDisabled',
    'maps',
    'maxVetoes',
    'motd',
    'onAcceptInvite',
    'onActiveDialogChange',
    'onActiveModeTabChange',
    'onCancelMatch',
    'onCreatePrivateRoom',
    'onCustomizationChange',
    'onDeclineInvite',
    'onDismissMotd',
    'onFindMatch',
    'onGraphicsQualityChange',
    'onInviteByNickname',
    'onInvitePlayer',
    'onJoinPrivateRoom',
    'onLeaveParty',
    'onlinePlayers',
    'onMasterVolumeChange',
    'onMusicVolumeChange',
    'onNicknameChange',
    'onPlayLocal',
    'onPostProcessingChange',
    'onSelectedModesChange',
    'onSettingsOpenChange',
    'onSfxVolumeChange',
    'onShadowsChange',
    'onToggleMapVeto',
    'party',
    'preset',
    'privateDisabled',
    'privateRoom',
    'profile',
    'queue',
    'selectedModes',
    'settings',
    'settingsOpen',
    'theme',
    'vetoedMapIds',
    'weapons'
  );

  return (
    <div
      {...rest}
      aria-label={resolveText(messages, 'port_lobby_aria_overlay', {})}
      class={lobbyOverlayRecipe({
        class: props.class,
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
      role="region"
    >
      <div class={lobbyOverlayParts.topRow}>
        <div class={lobbyOverlayParts.topLeft}>
          <div class={lobbyOverlayParts.brand}>
            <span class={lobbyOverlayParts.brandMark}>
              {resolveText(messages, 'port_lobby_brand', {})}
            </span>
          </div>
          <LobbyMotdCard
            class={lobbyOverlayParts.bulletin}
            motd={props.motd}
            onDismiss={props.onDismissMotd}
            preset={props.preset}
            theme={props.theme}
          />
        </div>

        <div class={lobbyOverlayParts.topRight}>
          <SdkButton
            class={lobbyOverlayParts.settingsButton}
            onClick={() => props.onSettingsOpenChange?.(true)}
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
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z" />
            </svg>
            <span>{resolveText(messages, 'port_lobby_settings', {})}</span>
          </SdkButton>

          <LobbyInviteBanner
            class={lobbyOverlayParts.invites}
            invites={props.incomingInvites}
            onAccept={props.onAcceptInvite}
            onDecline={props.onDeclineInvite}
            preset={props.preset}
            theme={props.theme}
          />
        </div>
      </div>

      <div aria-hidden="true" class={lobbyOverlayParts.center} />

      <div class={lobbyOverlayParts.bottomRow}>
        <LobbyProfileBanner
          inviteDisabled={props.inviteDisabled}
          onLeaveParty={props.onLeaveParty}
          onOpenCustomization={() =>
            props.onActiveDialogChange?.('customization')
          }
          onOpenInvite={() => props.onActiveDialogChange?.('invite')}
          party={props.party}
          preset={props.preset}
          profile={props.profile}
          theme={props.theme}
        />

        <LobbyPlayDock
          findMatchDisabled={props.findMatchDisabled}
          onCancelMatch={props.onCancelMatch}
          onFindMatch={props.onFindMatch}
          onOpenModes={() => props.onActiveDialogChange?.('modes')}
          preset={props.preset}
          queue={props.queue}
          selectedModes={props.selectedModes}
          theme={props.theme}
        />
      </div>

      <LobbyCustomizationDialog
        bots={props.bots}
        idles={props.idles}
        nickname={props.profile.nickname}
        onChange={props.onCustomizationChange}
        onNicknameChange={props.onNicknameChange}
        onOpenChange={(open) =>
          props.onActiveDialogChange?.(open ? 'customization' : null)
        }
        open={props.activeDialog === 'customization'}
        preset={props.preset}
        theme={props.theme}
        value={props.customization}
        weapons={props.weapons}
      />

      <LobbyInviteDialog
        onInviteByNickname={props.onInviteByNickname}
        onInvitePlayer={props.onInvitePlayer}
        onLeaveParty={props.onLeaveParty}
        onOpenChange={(open) =>
          props.onActiveDialogChange?.(open ? 'invite' : null)
        }
        onlinePlayers={props.onlinePlayers}
        open={props.activeDialog === 'invite'}
        party={props.party}
        preset={props.preset}
        theme={props.theme}
      />

      <LobbyModeDialog
        activeTab={props.activeModeTab}
        findMatchDisabled={props.findMatchDisabled}
        maps={props.maps}
        maxVetoes={props.maxVetoes}
        onActiveTabChange={props.onActiveModeTabChange}
        onCancelMatch={props.onCancelMatch}
        onCreatePrivateRoom={props.onCreatePrivateRoom}
        onFindMatch={props.onFindMatch}
        onJoinPrivateRoom={props.onJoinPrivateRoom}
        onOpenChange={(open) =>
          props.onActiveDialogChange?.(open ? 'modes' : null)
        }
        onPlayLocal={props.onPlayLocal}
        onSelectedModesChange={props.onSelectedModesChange}
        onToggleMapVeto={props.onToggleMapVeto}
        open={props.activeDialog === 'modes'}
        preset={props.preset}
        privateDisabled={props.privateDisabled}
        privateRoom={props.privateRoom}
        selectedModes={props.selectedModes}
        theme={props.theme}
        vetoedMapIds={props.vetoedMapIds}
      />

      <LobbySettingsDrawer
        onGraphicsQualityChange={props.onGraphicsQualityChange}
        onMasterVolumeChange={props.onMasterVolumeChange}
        onMusicVolumeChange={props.onMusicVolumeChange}
        onOpenChange={props.onSettingsOpenChange}
        onPostProcessingChange={props.onPostProcessingChange}
        onSfxVolumeChange={props.onSfxVolumeChange}
        onShadowsChange={props.onShadowsChange}
        open={props.settingsOpen}
        preset={props.preset}
        theme={props.theme}
        value={props.settings}
      />
    </div>
  );
}
