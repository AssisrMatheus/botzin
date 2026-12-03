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
/** Keeps the choice for this page when the browser refuses storage, so the screen cannot open twice. */
let chosenHere = false;

/** Whether this local player profile already chose a starting experience. */
export const onboarded = () => chosenHere || readPlayerValue(FIELD) !== null;

/**
 * Applies a starting experience to the saved graphics settings and marks the local profile as onboarded.
 * Classic is the Options screen's "Classic settings"; Modern is `modernExperienceSettings`. Foot IK is on in both.
 * @param choice the experience the player picked
 * @returns whether the graphics settings were accepted; the profile is marked either way
 */
export const chooseExperience = (choice: Experience) => {
  const applied =
    choice === 'classic'
      ? resetClassicVideoSettings()
      : applyModernVideoSettings();
  const settings = readPlayerSettings();
  if (!settings.footIk) writePlayerSettings({ ...settings, footIk: true });
  chosenHere = true;
  writePlayerValue(FIELD, JSON.stringify({ experience: choice, version: 1 }));
  return applied;
};
