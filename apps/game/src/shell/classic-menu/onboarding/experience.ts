// spec: docs/specs/ui/classic-menu.md#onboarding
import {
  readPlayerValue,
  writePlayerValue
} from '../../../classic-network/profile-storage.ts';
import {
  applyModernVideoSettings,
  resetClassicVideoSettings
} from '../../../engine/player-graphics.ts';
import {
  readPlayerSettings,
  writePlayerSettings
} from '../../../engine/player-settings.ts';

/** The two starting experiences the onboarding screen offers. */
export type Experience = 'classic' | 'modern';

const FIELD = 'onboarding';
/** A device-wide answer that seeds a new profile, as the other profile fields have; the browser harnesses set it. */
const DEVICE_KEY = 'botzin.onboarding.v1';
/** Whether this local player profile already chose a starting experience. */
export const onboarded = () => readPlayerValue(FIELD, DEVICE_KEY) !== null;

/**
 * Applies a starting experience to the saved graphics settings and marks the local profile as onboarded.
 * Classic is the Options screen's "Classic settings"; Modern is `modernExperienceSettings`. Foot IK is on in both; Positional audio is off in Classic and on in Modern (T-554).
 * @param choice the experience the player picked
 * @returns whether the graphics settings were accepted; the profile is marked either way
 */
export const chooseExperience = (choice: Experience) => {
  const applied =
    choice === 'classic'
      ? resetClassicVideoSettings()
      : applyModernVideoSettings();
  const settings = readPlayerSettings();
  const positionalAudio = choice === 'modern';
  if (!settings.footIk || settings.positionalAudio !== positionalAudio)
    writePlayerSettings({ ...settings, footIk: true, positionalAudio });
  writePlayerValue(
    FIELD,
    JSON.stringify({ experience: choice, version: 1 }),
    DEVICE_KEY
  );
  return applied;
};
