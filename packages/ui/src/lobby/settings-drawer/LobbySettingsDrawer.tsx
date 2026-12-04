// spec: docs/specs/ui/pre-match.md#components-and-entries
import type { ComponentProps } from '@solidjs/web';

import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@ui-sdk/solid/dialog';
import { Field, FieldLabel } from '@ui-sdk/solid/field';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue
} from '@ui-sdk/solid/slider';
import { Switch, SwitchThumb } from '@ui-sdk/solid/switch';
import { Toggle, ToggleGroup } from '@ui-sdk/solid/toggle';
import { For, omit, useContext } from 'solid-js';

import type { ClassValue } from '../../lib/cva.ts';
import type { PresetThemeProps } from '../../lib/variants.ts';
import type { LobbyGraphicsQuality, LobbySettingsValue } from '../types.ts';

import {
  MessagesContext,
  resolveText,
  type UiMessageKey
} from '../../lib/messages.ts';
import { LOBBY_GRAPHICS_QUALITIES } from '../types.ts';
import {
  lobbySettingsDrawerParts,
  lobbySettingsDrawerRecipe
} from './settings-drawer.recipe.ts';

const QUALITY_KEYS: Record<LobbyGraphicsQuality, UiMessageKey> = {
  high: 'port_lobby_settings_quality_high',
  low: 'port_lobby_settings_quality_low',
  medium: 'port_lobby_settings_quality_medium',
  ultra: 'port_lobby_settings_quality_ultra'
};

/** Props of `LobbySettingsDrawer`. */
export type LobbySettingsDrawerProps = Omit<
  ComponentProps<typeof DialogContent>,
  'children' | 'class'
> &
  PresetThemeProps & {
    /** Extra classes; a utility here wins over the recipe's for the same property. */
    readonly class?: ClassValue;
    /** Called when the Foot IK switch changes. */
    readonly onFootIkChange?: (enabled: boolean) => void;
    /** Called when the graphics quality preset changes. */
    readonly onGraphicsQualityChange?: (quality: LobbyGraphicsQuality) => void;
    /** Called when the master volume slider changes (0–100). */
    readonly onMasterVolumeChange?: (volume: number) => void;
    /** Called when the music volume slider changes (0–100). */
    readonly onMusicVolumeChange?: (volume: number) => void;
    /** Called when the drawer opens or closes. */
    readonly onOpenChange?: (open: boolean) => void;
    /** Called when the Positional audio switch changes. */
    readonly onPositionalAudioChange?: (enabled: boolean) => void;
    /** Called when the post-processing switch changes. */
    readonly onPostProcessingChange?: (enabled: boolean) => void;
    /** Called when the sound effects volume slider changes (0–100). */
    readonly onSfxVolumeChange?: (volume: number) => void;
    /** Called when the shadows switch changes. */
    readonly onShadowsChange?: (enabled: boolean) => void;
    /** Whether the drawer is open. */
    readonly open: boolean;
    /** Controlled graphics and volume values. */
    readonly value: LobbySettingsValue;
  };

/**
 * Right-sliding settings drawer exposing controlled graphics and audio volume controls via callbacks.
 * @param props the settings drawer props
 * @returns the ui-sdk Drawer subtree
 */
export function LobbySettingsDrawer(props: LobbySettingsDrawerProps) {
  const messages = useContext(MessagesContext);
  const rest = omit(
    props,
    'class',
    'onFootIkChange',
    'onGraphicsQualityChange',
    'onMasterVolumeChange',
    'onMusicVolumeChange',
    'onOpenChange',
    'onPositionalAudioChange',
    'onPostProcessingChange',
    'onSfxVolumeChange',
    'onShadowsChange',
    'open',
    'preset',
    'theme',
    'value'
  );

  /** Forwards a changed graphics quality preset. */
  const handleQualityChange = (next: string[]) => {
    const selected = next[0];
    if (
      selected !== undefined &&
      (LOBBY_GRAPHICS_QUALITIES as readonly string[]).includes(selected) &&
      selected !== props.value.graphicsQuality
    ) {
      props.onGraphicsQualityChange?.(selected as LobbyGraphicsQuality);
    }
  };

  /** Normalizes a ui-sdk slider value to a single number. */
  const toNumber = (value: number | readonly number[]): number =>
    typeof value === 'number' ? value : (value[0] ?? 0);

  return (
    <Dialog
      onOpenChange={(next) => props.onOpenChange?.(next)}
      open={props.open}
    >
      <DialogBackdrop class={lobbySettingsDrawerParts.backdrop} />
      <DialogContent
        {...rest}
        class={lobbySettingsDrawerRecipe({
          class: props.class,
          preset: props.preset,
          theme: props.theme
        })}
        data-game-preset={props.preset}
        data-game-theme={props.theme}
      >
        <div class={lobbySettingsDrawerParts.header}>
          <DialogTitle class={lobbySettingsDrawerParts.title}>
            {resolveText(messages, 'port_lobby_settings', {})}
          </DialogTitle>
          <DialogClose
            aria-label={resolveText(messages, 'port_lobby_close', {})}
            class={lobbySettingsDrawerParts.close}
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

        <div class={lobbySettingsDrawerParts.body}>
          <DialogDescription class="sr-only">
            {resolveText(messages, 'port_lobby_settings_description', {})}
          </DialogDescription>

          <section class={lobbySettingsDrawerParts.section}>
            <h3 class={lobbySettingsDrawerParts.sectionTitle}>
              {resolveText(messages, 'port_lobby_settings_graphics', {})}
            </h3>

            <div class="flex flex-col gap-1.5">
              <span class="text-game-fg-inverse typo-body">
                {resolveText(messages, 'port_lobby_settings_quality', {})}
              </span>
              <ToggleGroup
                aria-label={resolveText(
                  messages,
                  'port_lobby_settings_quality',
                  {}
                )}
                class="flex items-center gap-1.5"
                onValueChange={(next) => {
                  handleQualityChange(next);
                }}
                value={[props.value.graphicsQuality]}
              >
                <For each={LOBBY_GRAPHICS_QUALITIES}>
                  {(quality) => (
                    <Toggle
                      class={lobbySettingsDrawerParts.qualityButton}
                      value={quality}
                    >
                      {resolveText(messages, QUALITY_KEYS[quality], {})}
                    </Toggle>
                  )}
                </For>
              </ToggleGroup>
            </div>

            <Field class={lobbySettingsDrawerParts.row}>
              <FieldLabel class="text-game-fg-inverse typo-body">
                {resolveText(messages, 'port_lobby_settings_shadows', {})}
              </FieldLabel>
              <Switch
                checked={props.value.shadows}
                class={lobbySettingsDrawerParts.switchRoot}
                onCheckedChange={(checked) => props.onShadowsChange?.(checked)}
              >
                <SwitchThumb class={lobbySettingsDrawerParts.switchThumb} />
              </Switch>
            </Field>

            <Field class={lobbySettingsDrawerParts.row}>
              <FieldLabel class="text-game-fg-inverse typo-body">
                {resolveText(
                  messages,
                  'port_lobby_settings_post_processing',
                  {}
                )}
              </FieldLabel>
              <Switch
                checked={props.value.postProcessing}
                class={lobbySettingsDrawerParts.switchRoot}
                onCheckedChange={(checked) =>
                  props.onPostProcessingChange?.(checked)
                }
              >
                <SwitchThumb class={lobbySettingsDrawerParts.switchThumb} />
              </Switch>
            </Field>

            <Field class={lobbySettingsDrawerParts.row}>
              <FieldLabel class="text-game-fg-inverse typo-body">
                {resolveText(messages, 'port_lobby_settings_foot_ik', {})}
              </FieldLabel>
              <Switch
                checked={props.value.footIk}
                class={lobbySettingsDrawerParts.switchRoot}
                onCheckedChange={(checked) => props.onFootIkChange?.(checked)}
              >
                <SwitchThumb class={lobbySettingsDrawerParts.switchThumb} />
              </Switch>
            </Field>
          </section>

          <section class={lobbySettingsDrawerParts.section}>
            <h3 class={lobbySettingsDrawerParts.sectionTitle}>
              {resolveText(messages, 'port_lobby_settings_audio', {})}
            </h3>

            <Field class="flex flex-col gap-1">
              <Slider
                max={100}
                min={0}
                onValueChange={(next) =>
                  props.onMasterVolumeChange?.(toNumber(next))
                }
                step={1}
                value={props.value.masterVolume}
              >
                <div class={lobbySettingsDrawerParts.row}>
                  <FieldLabel class="text-game-fg-inverse typo-body">
                    {resolveText(
                      messages,
                      'port_lobby_settings_master_volume',
                      {}
                    )}
                  </FieldLabel>
                  <SliderValue class={lobbySettingsDrawerParts.sliderValue} />
                </div>
                <SliderControl class={lobbySettingsDrawerParts.sliderControl}>
                  <SliderTrack class={lobbySettingsDrawerParts.sliderTrack}>
                    <SliderIndicator
                      class={lobbySettingsDrawerParts.sliderIndicator}
                    />
                    <SliderThumb
                      aria-label={resolveText(
                        messages,
                        'port_lobby_settings_master_volume',
                        {}
                      )}
                      class={lobbySettingsDrawerParts.sliderThumb}
                    />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            </Field>

            <Field class="flex flex-col gap-1">
              <Slider
                max={100}
                min={0}
                onValueChange={(next) =>
                  props.onMusicVolumeChange?.(toNumber(next))
                }
                step={1}
                value={props.value.musicVolume}
              >
                <div class={lobbySettingsDrawerParts.row}>
                  <FieldLabel class="text-game-fg-inverse typo-body">
                    {resolveText(
                      messages,
                      'port_lobby_settings_music_volume',
                      {}
                    )}
                  </FieldLabel>
                  <SliderValue class={lobbySettingsDrawerParts.sliderValue} />
                </div>
                <SliderControl class={lobbySettingsDrawerParts.sliderControl}>
                  <SliderTrack class={lobbySettingsDrawerParts.sliderTrack}>
                    <SliderIndicator
                      class={lobbySettingsDrawerParts.sliderIndicator}
                    />
                    <SliderThumb
                      aria-label={resolveText(
                        messages,
                        'port_lobby_settings_music_volume',
                        {}
                      )}
                      class={lobbySettingsDrawerParts.sliderThumb}
                    />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            </Field>

            <Field class="flex flex-col gap-1">
              <Slider
                max={100}
                min={0}
                onValueChange={(next) =>
                  props.onSfxVolumeChange?.(toNumber(next))
                }
                step={1}
                value={props.value.sfxVolume}
              >
                <div class={lobbySettingsDrawerParts.row}>
                  <FieldLabel class="text-game-fg-inverse typo-body">
                    {resolveText(
                      messages,
                      'port_lobby_settings_sfx_volume',
                      {}
                    )}
                  </FieldLabel>
                  <SliderValue class={lobbySettingsDrawerParts.sliderValue} />
                </div>
                <SliderControl class={lobbySettingsDrawerParts.sliderControl}>
                  <SliderTrack class={lobbySettingsDrawerParts.sliderTrack}>
                    <SliderIndicator
                      class={lobbySettingsDrawerParts.sliderIndicator}
                    />
                    <SliderThumb
                      aria-label={resolveText(
                        messages,
                        'port_lobby_settings_sfx_volume',
                        {}
                      )}
                      class={lobbySettingsDrawerParts.sliderThumb}
                    />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            </Field>
            <Field class={lobbySettingsDrawerParts.row}>
              <FieldLabel class="text-game-fg-inverse typo-body">
                {resolveText(
                  messages,
                  'port_lobby_settings_positional_audio',
                  {}
                )}
              </FieldLabel>
              <Switch
                checked={props.value.positionalAudio}
                class={lobbySettingsDrawerParts.switchRoot}
                onCheckedChange={(checked) =>
                  props.onPositionalAudioChange?.(checked)
                }
              >
                <SwitchThumb class={lobbySettingsDrawerParts.switchThumb} />
              </Switch>
            </Field>
          </section>
        </div>

        <div class={lobbySettingsDrawerParts.footer}>
          <DialogClose class={lobbySettingsDrawerParts.done}>
            {resolveText(messages, 'port_lobby_done', {})}
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
