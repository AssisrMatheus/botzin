// spec: docs/specs/ui/pre-match.md#components-and-entries
import type { ComponentProps, JSX } from '@solidjs/web';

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
import { Toggle, ToggleGroup } from '@ui-sdk/solid/toggle';
import { For, omit, Show, useContext } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type {
  LobbyCustomizationOption,
  LobbyCustomizationValue
} from '../types.ts';

import { MessagesContext, resolveText } from '../../lib/messages.ts';
import { LobbySettingsButton } from '../settings-drawer/LobbySettingsButton.tsx';
import {
  lobbyCustomizationDialogParts,
  lobbyCustomizationDialogRecipe
} from './customization-dialog.recipe.ts';

const WEAPON_NONE_VALUE = '__none__';

/** Props of `LobbyCustomizationDialog`. */
export type LobbyCustomizationDialogProps = Omit<
  ComponentProps<typeof DialogContent>,
  'children' | 'class' | 'onChange'
> &
  PresetThemeProps & {
    /** Available bots the player may equip for the lineup. */
    readonly bots: readonly LobbyCustomizationOption[];
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Available idle poses. */
    readonly idles: readonly LobbyCustomizationOption[];
    /** Optional player nickname shown in an editable field when `onNicknameChange` is supplied. */
    readonly nickname?: string;
    /** Called when any customization choice changes. */
    readonly onChange?: (next: LobbyCustomizationValue) => void;
    /** Called when the player edits their nickname. */
    readonly onNicknameChange?: (nickname: string) => void;
    /** Called when the dialog opens or closes. */
    readonly onOpenChange?: (open: boolean) => void;
    /** Opens settings over this dialog. */
    readonly onOpenSettings?: () => void;
    /** Whether the dialog is open. */
    readonly open: boolean;
    /** Nested settings drawer, supplied by the lobby overlay. */
    readonly settingsDrawer?: JSX.Element;
    /** Current bot, idle, and optional showcase weapon selection. */
    readonly value: LobbyCustomizationValue;
    /** Optional showcase weapons; section is shown when non-empty. */
    readonly weapons?: readonly LobbyCustomizationOption[];
  };

/**
 * Controlled dialog for customizing the player's bot, idle pose, and optional showcase weapon in the 3D lobby lineup.
 * @param props the customization dialog props
 * @returns the ui-sdk Dialog subtree
 */
export function LobbyCustomizationDialog(props: LobbyCustomizationDialogProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'bots',
    'class',
    'idles',
    'nickname',
    'onChange',
    'onNicknameChange',
    'onOpenChange',
    'onOpenSettings',
    'open',
    'preset',
    'settingsDrawer',
    'theme',
    'value',
    'weapons'
  );

  /** Updates the selected bot id. */
  const selectBot = (values: string[]) => {
    const next = values[0];
    if (next !== undefined && next !== props.value.botId) {
      props.onChange?.({ ...props.value, botId: next });
    }
  };

  /** Updates the selected idle pose id. */
  const selectIdle = (values: string[]) => {
    const next = values[0];
    if (next !== undefined && next !== props.value.idleId) {
      props.onChange?.({ ...props.value, idleId: next });
    }
  };

  /** Updates the optional showcase weapon id. */
  const selectWeapon = (values: string[]) => {
    const next = values[0];
    if (next === undefined) return;
    const weaponId = next === WEAPON_NONE_VALUE ? null : next;
    if (weaponId !== (props.value.weaponId ?? null)) {
      props.onChange?.({ ...props.value, weaponId });
    }
  };

  /** Current weapon toggle group value. */
  const selectedWeaponValue = () => [props.value.weaponId ?? WEAPON_NONE_VALUE];

  return (
    <Dialog
      onOpenChange={(next) => props.onOpenChange?.(next)}
      open={props.open}
    >
      <DialogBackdrop class={lobbyCustomizationDialogParts.backdrop} />
      <DialogContent
        {...rest}
        class={lobbyCustomizationDialogRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      >
        <div class={lobbyCustomizationDialogParts.header}>
          <DialogTitle class={lobbyCustomizationDialogParts.title}>
            {resolveText(messages, 'port_lobby_customize_title', {})}
          </DialogTitle>
          <div class="flex shrink-0 items-center gap-2">
            <LobbySettingsButton compact onOpen={props.onOpenSettings} />
            <DialogClose
              aria-label={resolveText(messages, 'port_lobby_close', {})}
              class={lobbyCustomizationDialogParts.close}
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

        <div class={lobbyCustomizationDialogParts.body}>
          <DialogDescription class={lobbyCustomizationDialogParts.description}>
            {resolveText(messages, 'port_lobby_customize_description', {})}
          </DialogDescription>

          <Show when={props.onNicknameChange !== undefined}>
            <Field class="flex flex-col gap-1.5">
              <FieldLabel class={lobbyCustomizationDialogParts.groupLabel}>
                {resolveText(messages, 'port_lobby_customize_nickname', {})}
              </FieldLabel>
              <SdkInput
                class={lobbyCustomizationDialogParts.input}
                onValueChange={(nickname) => props.onNicknameChange?.(nickname)}
                placeholder={resolveText(
                  messages,
                  'port_lobby_invite_nickname_placeholder',
                  {}
                )}
                value={props.nickname ?? ''}
              />
            </Field>
          </Show>

          <section class="flex flex-col gap-2">
            <span class={lobbyCustomizationDialogParts.groupLabel}>
              {resolveText(messages, 'port_lobby_customize_bot', {})}
            </span>
            <ToggleGroup
              aria-label={resolveText(messages, 'port_lobby_customize_bot', {})}
              class={lobbyCustomizationDialogParts.optionGrid}
              onValueChange={(next) => {
                selectBot(next);
              }}
              value={[props.value.botId]}
            >
              <For each={props.bots}>
                {(bot) => (
                  <Toggle
                    class={lobbyCustomizationDialogParts.option}
                    value={bot.id}
                  >
                    <span class={lobbyCustomizationDialogParts.optionTitle}>
                      {bot.label}
                    </span>
                    <Show when={bot.subtitle !== undefined}>
                      <span
                        class={lobbyCustomizationDialogParts.optionSubtitle}
                      >
                        {bot.subtitle}
                      </span>
                    </Show>
                  </Toggle>
                )}
              </For>
            </ToggleGroup>
          </section>

          <section class="flex flex-col gap-2">
            <span class={lobbyCustomizationDialogParts.groupLabel}>
              {resolveText(messages, 'port_lobby_customize_idle', {})}
            </span>
            <ToggleGroup
              aria-label={resolveText(
                messages,
                'port_lobby_customize_idle',
                {}
              )}
              class={lobbyCustomizationDialogParts.optionGrid}
              onValueChange={(next) => {
                selectIdle(next);
              }}
              value={[props.value.idleId]}
            >
              <For each={props.idles}>
                {(idle) => (
                  <Toggle
                    class={lobbyCustomizationDialogParts.option}
                    value={idle.id}
                  >
                    <span class={lobbyCustomizationDialogParts.optionTitle}>
                      {idle.label}
                    </span>
                    <Show when={idle.subtitle !== undefined}>
                      <span
                        class={lobbyCustomizationDialogParts.optionSubtitle}
                      >
                        {idle.subtitle}
                      </span>
                    </Show>
                  </Toggle>
                )}
              </For>
            </ToggleGroup>
          </section>

          <Show when={(props.weapons?.length ?? 0) > 0}>
            <section class="flex flex-col gap-2">
              <span class={lobbyCustomizationDialogParts.groupLabel}>
                {resolveText(messages, 'port_lobby_customize_weapon', {})}
              </span>
              <ToggleGroup
                aria-label={resolveText(
                  messages,
                  'port_lobby_customize_weapon',
                  {}
                )}
                class={lobbyCustomizationDialogParts.optionGrid}
                onValueChange={(next) => {
                  selectWeapon(next);
                }}
                value={selectedWeaponValue()}
              >
                <Toggle
                  class={lobbyCustomizationDialogParts.option}
                  value={WEAPON_NONE_VALUE}
                >
                  <span class={lobbyCustomizationDialogParts.optionTitle}>
                    {resolveText(
                      messages,
                      'port_lobby_customize_weapon_none',
                      {}
                    )}
                  </span>
                </Toggle>
                <For each={props.weapons ?? []}>
                  {(weapon) => (
                    <Toggle
                      class={lobbyCustomizationDialogParts.option}
                      value={weapon.id}
                    >
                      <span class={lobbyCustomizationDialogParts.optionTitle}>
                        {weapon.label}
                      </span>
                      <Show when={weapon.subtitle !== undefined}>
                        <span
                          class={lobbyCustomizationDialogParts.optionSubtitle}
                        >
                          {weapon.subtitle}
                        </span>
                      </Show>
                    </Toggle>
                  )}
                </For>
              </ToggleGroup>
            </section>
          </Show>
        </div>

        <div class={lobbyCustomizationDialogParts.footer}>
          <DialogClose class={lobbyCustomizationDialogParts.done}>
            {resolveText(messages, 'port_lobby_done', {})}
          </DialogClose>
        </div>
        {props.settingsDrawer}
      </DialogContent>
    </Dialog>
  );
}
