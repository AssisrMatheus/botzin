// T-554: the Positional audio setting and its lever. The setting is the player's (Options, both menus) in every build;
// the lever (`audio.positional`) exists only in development and debug builds (INV-LEVERS-002), where a written `on` or
// `off` wins over the setting until the page reloads. Presentation only: nothing the simulation reads.
import { defineLevers } from '@botzin/levers/schema';

/** The `audio` group: what the player's Positional audio setting can be overridden with. */
// spec: docs/specs/game/engine/audio.md#positional-audio-setting
export const audioLevers = defineLevers(
  'audio',
  {
    positional: {
      cite: 'T-554 (owner, 2026-12-04): `setting` follows the player’s Positional audio setting; `off` plays the blimp loop as the original does (`inverse` panner, gain 0 at the maximum distance, `AudioActorHalfLooping3d`); `on` fades it to 0 at the maximum distance (`linear` panner)',
      options: ['setting', 'off', 'on'],
      value: 'setting'
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/audio/audio-params.ts'
  }
);

/** The `audio.positional` values. */
export type PositionalMode = 'off' | 'on' | 'setting';

/** The live lever values; `positional` is the explicit mode the lever wrote, or `setting`. */
export const audioParams: { positional: PositionalMode } = {
  positional: 'setting'
};
const source = { setting: false };
const listeners = new Set<(on: boolean) => void>();

/** Whether positional audio is in use: the lever's `on` or `off`, else the player's setting. */
export const positionalAudioOn = () =>
  audioParams.positional === 'setting'
    ? source.setting
    : audioParams.positional === 'on';

/** Runs `change` when the resolved value changes; the returned function stops it. */
export const onPositionalAudioChange = (change: (on: boolean) => void) => {
  listeners.add(change);

  return () => {
    listeners.delete(change);
  };
};

/** How many followers are registered, for the check that a disposed scene left none. */
export const positionalAudioFollowers = () => listeners.size;

/** Tells the followers, only when the resolved value moved. */
const update = (apply: () => void) => {
  const before = positionalAudioOn();
  apply();
  const after = positionalAudioOn();

  if (after !== before) for (const listener of listeners) listener(after);
};

/** Applies the player's setting, at once, mid-match too. */
// spec: docs/specs/game/engine/audio.md#positional-audio-setting
export const setPositionalAudioSetting = (on: boolean) => {
  update(() => {
    source.setting = on;
  });
};

/** Drops the lever override and the setting, as a page reload does (tests share this module's state). */
export const resetPositionalAudio = () => {
  update(() => {
    audioParams.positional = 'setting';
    source.setting = false;
  });
};

/** The lever binding of `audio.positional` (debug builds): a write overrides the setting. */
// spec: docs/specs/game/engine/audio.md#positional-audio-setting
export const positionalModeCell = {
  /** The mode set explicitly, or `setting`. */
  read: () => audioParams.positional,
  /** Sets the mode; `on` and `off` win over the setting from now on. */
  write: (mode: string) => {
    if (mode !== 'on' && mode !== 'off' && mode !== 'setting') return;
    update(() => {
      audioParams.positional = mode;
    });
  }
};
