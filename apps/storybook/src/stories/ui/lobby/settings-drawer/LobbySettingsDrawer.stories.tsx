// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbySettingsDrawer } from '@botzin/ui/lobby/settings-drawer';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    open: true,
    value: {
      graphicsQuality: 'high' as const,
      masterVolume: 80,
      musicVolume: 55,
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
