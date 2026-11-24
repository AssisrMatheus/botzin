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
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/solid/tabs';
import { Toggle, ToggleGroup } from '@ui-sdk/solid/toggle';
import { createSignal, For, omit, Show, useContext } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type {
  LobbyMapOption,
  LobbyMatchMode,
  LobbyModeTab,
  LobbyPrivateRoomState
} from '../types.ts';

import {
  MessagesContext,
  resolveText,
  type UiMessageKey
} from '../../lib/messages.ts';
import { LobbySettingsButton } from '../settings-drawer/LobbySettingsButton.tsx';
import { LOBBY_MATCH_MODES } from '../types.ts';
import {
  lobbyModeDialogParts,
  lobbyModeDialogRecipe
} from './mode-dialog.recipe.ts';

const MODE_KEYS: Record<LobbyMatchMode, UiMessageKey> = {
  '1x1': 'port_lobby_mode_1x1',
  '2x2': 'port_lobby_mode_2x2',
  '3x3': 'port_lobby_mode_3x3'
};

const TEAM_SLOTS = {
  '1x1': [1],
  '2x2': [1, 2],
  '3x3': [1, 2, 3]
} as const satisfies Record<LobbyMatchMode, readonly number[]>;

/** Props of `LobbyModeDialog`. */
export type LobbyModeDialogProps = Omit<
  ComponentProps<typeof DialogContent>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** Controlled active tab; defaults to `'matchmaking'`. */
    readonly activeTab?: LobbyModeTab;
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Disables Find Match even when modes are selected. */
    readonly findMatchDisabled?: boolean;
    /** Available maps for the Map Veto tab. */
    readonly maps: readonly LobbyMapOption[];
    /** Maximum number of maps the player may veto. */
    readonly maxVetoes: number;
    /** Called when switching tabs. */
    readonly onActiveTabChange?: (tab: LobbyModeTab) => void;
    /** Called when cancelling/closing a waiting private room. */
    readonly onCancelMatch?: () => void;
    /** Called when clicking Create Room in the Private tab with the chosen size and map id. */
    readonly onCreatePrivateRoom?: (size: LobbyMatchMode, map: string) => void;
    /** Called when clicking Find Match from the Matchmaking tab. */
    readonly onFindMatch?: () => void;
    /** Called when submitting a room code in the Private tab. */
    readonly onJoinPrivateRoom?: (code: string) => void;
    /** Called when opening or closing the dialog. */
    readonly onOpenChange?: (open: boolean) => void;
    /** Opens settings over this dialog. */
    readonly onOpenSettings?: () => void;
    /** Called when launching local practice from the Private tab. */
    readonly onPlayLocal?: () => void;
    /** Called when the multi-selected queues change. */
    readonly onSelectedModesChange?: (modes: readonly LobbyMatchMode[]) => void;
    /** Called when toggling a map veto. */
    readonly onToggleMapVeto?: (mapId: string) => void;
    /** Whether the dialog is open. */
    readonly open: boolean;
    /** Disables private-room creation and joining while leaving practice available. */
    readonly privateDisabled?: boolean;
    /** Optional private room state (active code, busy, real error). */
    readonly privateRoom?: LobbyPrivateRoomState;
    /** Currently selected matchmaking modes (`1x1`, `2x2`, `3x3`). */
    readonly selectedModes: readonly LobbyMatchMode[];
    /** Nested settings drawer, supplied by the lobby overlay. */
    readonly settingsDrawer?: JSX.Element;
    /** Currently vetoed map IDs. */
    readonly vetoedMapIds: readonly string[];
  };

/**
 * Controlled tabbed dialog for multi-selecting matchmaking modes (`1x1`, `2x2`, `3x3`), managing map vetoes, and
 * creating or joining private rooms by code.
 * @param props the mode dialog props
 * @returns the ui-sdk Dialog subtree
 */
export function LobbyModeDialog(props: LobbyModeDialogProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'activeTab',
    'class',
    'findMatchDisabled',
    'maps',
    'maxVetoes',
    'onActiveTabChange',
    'onCancelMatch',
    'onCreatePrivateRoom',
    'onFindMatch',
    'onJoinPrivateRoom',
    'onOpenChange',
    'onOpenSettings',
    'onPlayLocal',
    'onSelectedModesChange',
    'onToggleMapVeto',
    'open',
    'preset',
    'privateDisabled',
    'privateRoom',
    'selectedModes',
    'settingsDrawer',
    'theme',
    'vetoedMapIds'
  );

  const [joinCode, setJoinCode] = createSignal('');
  const [privateSize, setPrivateSize] = createSignal<LobbyMatchMode>('1x1');
  const [privateMapId, setPrivateMapId] = createSignal<string>('');

  /** Resolved map id for private room creation. */
  const selectedPrivateMap = (): string => {
    const chosen = privateMapId();
    if (chosen !== '' && props.maps.some((map) => map.id === chosen)) {
      return chosen;
    }
    return props.maps[0]?.id ?? '';
  };

  let codeInputRef: HTMLInputElement | undefined;

  /** Selects the readonly room code field and copies it to the clipboard when available. */
  const copyRoomCode = (code: string) => {
    codeInputRef?.focus();
    codeInputRef?.select();
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard.writeText(code).catch(() => undefined);
    }
  };

  /** Remaining map veto budget. */
  const remainingVetoes = () =>
    Math.max(0, props.maxVetoes - props.vetoedMapIds.length);

  /** Whether a map id is currently vetoed. */
  const isVetoed = (mapId: string): boolean =>
    props.vetoedMapIds.includes(mapId);

  /** Blocks private-room network actions while offline, ineligible, or busy. */
  const privateUnavailable = () =>
    props.privateDisabled === true || props.privateRoom?.busy === true;

  /** Filters and forwards updated matchmaking queue modes. */
  const handleModesChange = (next: string[]) => {
    const valid = next.filter((value): value is LobbyMatchMode =>
      (LOBBY_MATCH_MODES as readonly string[]).includes(value)
    );
    props.onSelectedModesChange?.(valid);
  };

  /** Submits a private room code to join. */
  const handleJoinSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = joinCode().trim();
    if (trimmed.length === 0 || privateUnavailable()) return;
    props.onJoinPrivateRoom?.(trimmed);
  };

  return (
    <Dialog
      onOpenChange={(next) => props.onOpenChange?.(next)}
      open={props.open}
    >
      <DialogBackdrop class={lobbyModeDialogParts.backdrop} />
      <DialogContent
        {...rest}
        class={lobbyModeDialogRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      >
        <div class={lobbyModeDialogParts.header}>
          <DialogTitle class={lobbyModeDialogParts.title}>
            {resolveText(messages, 'port_lobby_mode_title', {})}
          </DialogTitle>
          <div class="flex shrink-0 items-center gap-2">
            <LobbySettingsButton compact onOpen={props.onOpenSettings} />
            <DialogClose
              aria-label={resolveText(messages, 'port_lobby_close', {})}
              class={lobbyModeDialogParts.close}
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

        <div class={lobbyModeDialogParts.body}>
          <DialogDescription class="sr-only">
            {resolveText(messages, 'port_lobby_mode_description', {})}
          </DialogDescription>

          <Tabs
            class="flex flex-col gap-4"
            defaultValue={props.activeTab ?? 'matchmaking'}
            onValueChange={(next) => {
              if (
                next === 'matchmaking' ||
                next === 'map-veto' ||
                next === 'private'
              ) {
                props.onActiveTabChange?.(next);
              }
            }}
            value={props.activeTab}
          >
            <TabsList
              aria-label={resolveText(messages, 'port_lobby_mode_title', {})}
              class={lobbyModeDialogParts.tabList}
            >
              <TabsTab class={lobbyModeDialogParts.tab} value="matchmaking">
                {resolveText(messages, 'port_lobby_mode_tab_matchmaking', {})}
              </TabsTab>
              <TabsTab class={lobbyModeDialogParts.tab} value="map-veto">
                {resolveText(messages, 'port_lobby_mode_tab_map_veto', {})}
              </TabsTab>
              <TabsTab class={lobbyModeDialogParts.tab} value="private">
                {resolveText(messages, 'port_lobby_mode_tab_private', {})}
              </TabsTab>
            </TabsList>

            <TabsPanel class="flex flex-col gap-3" value="matchmaking">
              <p class={lobbyModeDialogParts.description}>
                {resolveText(messages, 'port_lobby_mode_select_hint', {})}
              </p>
              <ToggleGroup
                aria-label={resolveText(
                  messages,
                  'port_lobby_mode_tab_matchmaking',
                  {}
                )}
                class={lobbyModeDialogParts.modeGrid}
                multiple
                onValueChange={(next) => {
                  handleModesChange(next);
                }}
                value={[...props.selectedModes]}
              >
                <For each={LOBBY_MATCH_MODES}>
                  {(mode) => (
                    <Toggle class={lobbyModeDialogParts.modeCard} value={mode}>
                      <span
                        aria-hidden="true"
                        class={lobbyModeDialogParts.formation}
                      >
                        <span class={lobbyModeDialogParts.teamRed}>
                          <For each={TEAM_SLOTS[mode]}>
                            {() => (
                              <span class={lobbyModeDialogParts.teamSlot} />
                            )}
                          </For>
                        </span>
                        <span class={lobbyModeDialogParts.teamDivider} />
                        <span class={lobbyModeDialogParts.teamWhite}>
                          <For each={TEAM_SLOTS[mode]}>
                            {() => (
                              <span class={lobbyModeDialogParts.teamSlot} />
                            )}
                          </For>
                        </span>
                      </span>
                      <span class={lobbyModeDialogParts.modeLabel}>
                        {resolveText(messages, MODE_KEYS[mode], {})}
                      </span>
                    </Toggle>
                  )}
                </For>
              </ToggleGroup>
            </TabsPanel>

            <TabsPanel class="flex flex-col gap-3" value="map-veto">
              <div class="flex items-center justify-between gap-2">
                <span class="text-game-fg-chat typo-hud-label-strong uppercase">
                  {resolveText(messages, 'port_lobby_veto_remaining', {
                    remaining: String(remainingVetoes())
                  })}
                </span>
              </div>
              <Show
                fallback={
                  <p class={lobbyModeDialogParts.empty}>
                    {resolveText(messages, 'port_lobby_veto_empty', {})}
                  </p>
                }
                when={props.maps.length > 0}
              >
                <div class={lobbyModeDialogParts.mapGrid}>
                  <For each={props.maps}>
                    {(map) => {
                      /** Whether this map is vetoed. */
                      const pressed = () => isVetoed(map.id);
                      /** Disables vetoing another map once the budget is exhausted. */
                      const disabled = () =>
                        !pressed() && remainingVetoes() <= 0;
                      return (
                        <Toggle
                          class={lobbyModeDialogParts.vetoCard}
                          disabled={disabled()}
                          onPressedChange={() =>
                            props.onToggleMapVeto?.(map.id)
                          }
                          pressed={pressed()}
                        >
                          <MapPreview url={map.previewUrl} />
                          <span class="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                            <span class="min-w-0 wrap-break-word typo-heading">
                              {map.name}
                            </span>
                            <Show when={pressed()}>
                              <span class={lobbyModeDialogParts.vetoLabel}>
                                {resolveText(
                                  messages,
                                  'port_lobby_veto_active',
                                  {}
                                )}
                              </span>
                            </Show>
                          </span>
                          <Show when={map.subtitle !== undefined}>
                            <span class="text-game-fg-muted typo-hud-label">
                              {map.subtitle}
                            </span>
                          </Show>
                        </Toggle>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </TabsPanel>

            <TabsPanel class="flex flex-col gap-4" value="private">
              <div class="flex flex-col gap-2">
                <span class="text-game-fg-chat typo-hud-label-strong uppercase">
                  {resolveText(messages, 'port_lobby_private_size', {})}
                </span>
                <ToggleGroup
                  aria-label={resolveText(
                    messages,
                    'port_lobby_private_size',
                    {}
                  )}
                  class={lobbyModeDialogParts.modeGrid}
                  onValueChange={(next) => {
                    const picked = next[0];
                    if (
                      picked === '1x1' ||
                      picked === '2x2' ||
                      picked === '3x3'
                    ) {
                      setPrivateSize(picked);
                    }
                  }}
                  value={[privateSize()]}
                >
                  <For each={LOBBY_MATCH_MODES}>
                    {(mode) => (
                      <Toggle class={lobbyModeDialogParts.tab} value={mode}>
                        {resolveText(messages, MODE_KEYS[mode], {})}
                      </Toggle>
                    )}
                  </For>
                </ToggleGroup>
              </div>

              <Show when={props.maps.length > 0}>
                <div class="flex flex-col gap-2">
                  <span class="text-game-fg-chat typo-hud-label-strong uppercase">
                    {resolveText(messages, 'port_lobby_private_map', {})}
                  </span>
                  <ToggleGroup
                    aria-label={resolveText(
                      messages,
                      'port_lobby_private_map',
                      {}
                    )}
                    class={lobbyModeDialogParts.mapGrid}
                    onValueChange={(next) => {
                      const picked = next[0];
                      if (picked !== undefined) setPrivateMapId(picked);
                    }}
                    value={[selectedPrivateMap()]}
                  >
                    <For each={props.maps}>
                      {(map) => (
                        <Toggle
                          class={lobbyModeDialogParts.mapCard}
                          value={map.id}
                        >
                          <MapPreview url={map.previewUrl} />
                          <span class="min-w-0 wrap-break-word typo-heading">
                            {map.name}
                          </span>
                          <Show when={map.subtitle !== undefined}>
                            <span class="text-game-fg-muted typo-hud-label">
                              {map.subtitle}
                            </span>
                          </Show>
                        </Toggle>
                      )}
                    </For>
                  </ToggleGroup>
                </div>
              </Show>

              <div class="flex flex-wrap items-center gap-2">
                <SdkButton
                  class={lobbyModeDialogParts.primaryCta}
                  disabled={privateUnavailable()}
                  onClick={() =>
                    props.onCreatePrivateRoom?.(
                      privateSize(),
                      selectedPrivateMap()
                    )
                  }
                >
                  {resolveText(messages, 'port_lobby_private_create', {})}
                </SdkButton>
                <Show when={props.onPlayLocal !== undefined}>
                  <SdkButton
                    class={lobbyModeDialogParts.secondaryCta}
                    onClick={() => props.onPlayLocal?.()}
                  >
                    {resolveText(messages, 'port_lobby_private_play_local', {})}
                  </SdkButton>
                </Show>
              </div>

              <Show when={props.privateRoom?.code}>
                {(code) => (
                  <div class={lobbyModeDialogParts.codeBox}>
                    <Field class="flex min-w-0 flex-1 items-center gap-2">
                      <FieldLabel class="shrink-0 text-game-fg-chat typo-hud-label uppercase">
                        {resolveText(
                          messages,
                          'port_lobby_private_share_code',
                          {}
                        )}
                      </FieldLabel>
                      <SdkInput
                        class={lobbyModeDialogParts.input}
                        onClick={(event) => {
                          event.currentTarget.select();
                        }}
                        readonly
                        ref={(el) => {
                          codeInputRef = el;
                        }}
                        value={code()}
                      />
                    </Field>
                    <SdkButton
                      class={lobbyModeDialogParts.secondaryCta}
                      onClick={() => {
                        copyRoomCode(code());
                      }}
                    >
                      {resolveText(messages, 'port_lobby_private_copy', {})}
                    </SdkButton>
                    <Show when={props.onCancelMatch !== undefined}>
                      <SdkButton
                        class={lobbyModeDialogParts.secondaryCta}
                        onClick={() => props.onCancelMatch?.()}
                      >
                        {resolveText(messages, 'port_lobby_private_cancel', {})}
                      </SdkButton>
                    </Show>
                  </div>
                )}
              </Show>

              <form class="flex flex-col gap-2" onSubmit={handleJoinSubmit}>
                <Field class="flex flex-col gap-1.5">
                  <FieldLabel class="text-game-fg-chat typo-hud-label-strong uppercase">
                    {resolveText(messages, 'port_lobby_private_code_label', {})}
                  </FieldLabel>
                  <div class="flex items-center gap-2">
                    <SdkInput
                      class={lobbyModeDialogParts.input}
                      disabled={privateUnavailable()}
                      onValueChange={setJoinCode}
                      placeholder={resolveText(
                        messages,
                        'port_lobby_private_code_placeholder',
                        {}
                      )}
                      value={joinCode()}
                    />
                    <SdkButton
                      class={lobbyModeDialogParts.secondaryCta}
                      disabled={
                        joinCode().trim().length === 0 || privateUnavailable()
                      }
                      type="submit"
                    >
                      {resolveText(messages, 'port_lobby_private_join', {})}
                    </SdkButton>
                  </div>
                </Field>
              </form>

              <Show when={props.privateRoom?.error}>
                {(error) => (
                  <p class={lobbyModeDialogParts.error} role="alert">
                    {error()}
                  </p>
                )}
              </Show>
            </TabsPanel>
          </Tabs>
        </div>

        <div class={lobbyModeDialogParts.footer}>
          <DialogClose class={lobbyModeDialogParts.secondaryCta}>
            {resolveText(messages, 'port_lobby_done', {})}
          </DialogClose>
          <Show when={props.onFindMatch !== undefined}>
            <SdkButton
              class={lobbyModeDialogParts.primaryCta}
              disabled={
                props.findMatchDisabled === true ||
                props.selectedModes.length === 0
              }
              onClick={() => props.onFindMatch?.()}
            >
              {resolveText(messages, 'port_lobby_find_match', {})}
            </SdkButton>
          </Show>
        </div>
        {props.settingsDrawer}
      </DialogContent>
    </Dialog>
  );
}

/** Shows the optional arena art over the grid that fills missing previews. */
function MapPreview(props: { readonly url?: string }) {
  return (
    <span aria-hidden="true" class={lobbyModeDialogParts.mapPreview}>
      <Show when={props.url}>
        {(url) => (
          <img
            alt=""
            class={lobbyModeDialogParts.mapImage}
            decoding="async"
            loading="lazy"
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
            onLoad={(event) => {
              event.currentTarget.hidden = false;
            }}
            src={url()}
          />
        )}
      </Show>
    </span>
  );
}
