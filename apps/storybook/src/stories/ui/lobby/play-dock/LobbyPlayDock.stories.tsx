// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyPlayDock } from '@botzin/ui/lobby/play-dock';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    queue: { state: 'idle' as const },
    selectedModes: ['1x1', '2x2'] as const
  },
  component: LobbyPlayDock,
  /** Draws the lower-right matchmaking dock. */
  render: (args) => <LobbyPlayDock {...args} />,
  title: 'Lobby/LobbyPlayDock'
});

/** Ready to queue with selected modes and the yellow metallic Find Match CTA. */
export const Idle = meta.story({});

/** Actively searching for a match with live status and Cancel action. */
export const Searching = meta.story({
  args: {
    queue: {
      elapsedSeconds: 47,
      region: 'SA-East',
      state: 'searching' as const,
      statusText: 'Expanding skill range'
    }
  }
});

/** Idle with the whole status line linking back to a match this device can still rejoin. */
export const RejoinLink = meta.story({
  args: {
    queue: {
      state: 'idle' as const,
      statusHref: 'https://botzin.test/?match#r=room&s=secret',
      statusText: 'Return to your match in room 68f562cbe1c9a37f.'
    }
  }
});

/** Match found state before connecting. */
export const MatchFound = meta.story({
  args: {
    queue: {
      state: 'match-found' as const,
      statusText: 'Brave River · 2x2'
    }
  }
});
