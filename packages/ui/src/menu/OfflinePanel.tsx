// spec: docs/specs/release/offline.md#readiness
import { For, Show } from 'solid-js';

import type { PresetThemeProps } from '../lib/variants.ts';

import { Button } from '../button/Button.tsx';
import { menuPart } from './menu.recipe.ts';

/** One action the strip offers in its current state. */
export type OfflineAction = {
  readonly disabled?: boolean;
  /** A stable key (`install`, `download`, `solo`, `update`, `retry`). */
  readonly id: string;
  readonly label: string;
  readonly onPress: () => void;
};

/** Props of `OfflinePanel`: localized text and the actions of the current state, all from the container. */
export type OfflinePanelProps = PresetThemeProps & {
  readonly actions: readonly OfflineAction[];
  /** The region's accessible name ("Offline play"). */
  readonly label: string;
  /** The download's progress, 0 to 1, while it runs. */
  readonly progress?: number;
  /** The progress as text ("12 of 64 MB"), read with the meter. */
  readonly progressText?: string;
  /** The current state in words. */
  readonly status: string;
  /** `error` marks a failed state for assistive technology and colour. */
  readonly tone?: 'error' | 'normal';
};

/**
 * The main menu's offline strip: whether the game is ready to play offline, the download's progress, and the actions
 * the state allows (install the app, download the release, play solo, apply an update).
 * @param props the strip's props
 * @returns the strip
 */
export function OfflinePanel(props: OfflinePanelProps) {
  return (
    <section
      aria-label={props.label}
      class={menuPart({
        part: 'offline',
        preset: props.preset,
        theme: props.theme
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    >
      <p
        class={menuPart({ part: 'offlineStatus' })}
        data-tone={props.tone ?? 'normal'}
        role={props.tone === 'error' ? 'alert' : 'status'}
      >
        {props.status}
      </p>
      <Show when={props.progress !== undefined}>
        <span
          aria-label={props.label}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round((props.progress ?? 0) * 100)}
          aria-valuetext={props.progressText}
          class={menuPart({ part: 'offlineMeter' })}
          role="progressbar"
          style={{ '--offline-progress': String(props.progress ?? 0) }}
        />
      </Show>
      <For each={props.actions} keyed={(action) => action.id}>
        {(action) => (
          <Button
            data-offline-action={action().id}
            disabled={action().disabled}
            onClick={() => {
              action().onPress();
            }}
            size="sm"
          >
            {action().label}
          </Button>
        )}
      </For>
    </section>
  );
}
