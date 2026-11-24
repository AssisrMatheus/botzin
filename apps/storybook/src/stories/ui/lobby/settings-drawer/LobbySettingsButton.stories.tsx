// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbySettingsButton } from '@botzin/ui/lobby/settings-drawer';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    compact: true,
    /** Provides the trigger's action in the isolated story. */
    onOpen: () => undefined
  },
  component: LobbySettingsButton,
  /** Draws the localized settings trigger from a lobby dialog header. */
  render: (args) => <LobbySettingsButton {...args} />,
  title: 'Lobby/LobbySettingsButton'
});

/** Compact Settings control, with the label visually hidden on narrow screens. */
export const Compact = meta.story({});
