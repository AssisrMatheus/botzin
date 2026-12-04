// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbySettingsDrawer } from '@botzin/ui/lobby/settings-drawer';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    open: true,
    value: {
      footIk: true,
      graphicsQuality: 'high' as const,
      masterVolume: 80,
      musicVolume: 55,
      positionalAudio: true,
      postProcessing: true,
      sfxVolume: 90,
      shadows: true
    }
  },
  component: LobbySettingsDrawer,
  /** Draws the right-sliding settings drawer. */
  render: (args) => <LobbySettingsDrawer {...args} />,
  title: 'Lobby/LobbySettingsDrawer'
});

/** Open settings drawer sliding from the right edge. */
export const Open = meta.story({});

/** T-537: Foot IK switched off (the body still rests on the ground; the legs do not bend). */
export const FootIkOff = meta.story({
  args: {
    value: {
      footIk: false,
      graphicsQuality: 'high' as const,
      masterVolume: 80,
      musicVolume: 55,
      positionalAudio: true,
      postProcessing: true,
      sfxVolume: 90,
      shadows: true
    }
  }
});

/** T-554: Positional audio switched off (the blimp loop plays as the original does). */
export const PositionalAudioOff = meta.story({
  args: {
    value: {
      footIk: true,
      graphicsQuality: 'high' as const,
      masterVolume: 80,
      musicVolume: 55,
      positionalAudio: false,
      postProcessing: true,
      sfxVolume: 90,
      shadows: true
    }
  }
});
