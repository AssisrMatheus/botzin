// T-537: the match follows the player's Foot IK setting (Options, both menus) from its start and through every stored
// change, so a change applies mid-match without a reload. In development and debug builds a `groundDrop.mode` lever
// write wins over it (`ground-drop-params.ts`); a production build has no lever and only the setting.
import {
  onPlayerSettingsChange,
  readPlayerSettings
} from '../../engine/player-settings.ts';
import { setFootIkSetting } from '../../render-kit/animation/ground-drop-params.ts';

/** Applies the stored Foot IK setting now and on each change; the returned function stops following it. */
// spec: docs/specs/game/engine/animation.md#foot-ik-setting
export const followFootIkSetting = () => {
  setFootIkSetting(readPlayerSettings().footIk);

  return onPlayerSettingsChange((value) => {
    setFootIkSetting(value.footIk);
  });
};
