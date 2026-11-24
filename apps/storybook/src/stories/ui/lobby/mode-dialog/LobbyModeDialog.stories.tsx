// spec: docs/specs/ui/pre-match.md#components-and-entries
import { LobbyModeDialog } from '@botzin/ui/lobby/mode-dialog';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    activeTab: 'matchmaking' as const,
    maps: [
      { id: 'brave-river', name: 'Brave River', subtitle: 'Canyon' },
      { id: 'iron-dock', name: 'Iron Dock', subtitle: 'Harbor' },
      { id: 'solar-ridge', name: 'Solar Ridge', subtitle: 'Highland' }
    ],
    maxVetoes: 2,
    /** No-op story callback. */
    onCancelMatch: () => undefined,
    /** No-op story callback. */
    onFindMatch: () => undefined,
    /** No-op story callback. */
    onPlayLocal: () => undefined,
    open: true,
    privateRoom: { code: 'BZ-4821' },
    selectedModes: ['1x1', '2x2'] as const,
    vetoedMapIds: ['iron-dock']
  },
  component: LobbyModeDialog,
  /** Draws the tabbed Match Modes dialog. */
  render: (args) => <LobbyModeDialog {...args} />,
  title: 'Lobby/LobbyModeDialog'
});

/** Matchmaking tab with 1x1 and 2x2 multi-selected. */
export const Matchmaking = meta.story({});

/** Map Veto tab showing vetoed arenas and remaining budget. */
export const MapVeto = meta.story({
  args: {
    activeTab: 'map-veto',
    maps: [
      {
        id: 'world_1',
        name: 'Green Land',
        previewUrl: 'assets/lobby/maps/world_1.png'
      },
      { id: 'iron-dock', name: 'Iron Dock', subtitle: 'Harbor' },
      { id: 'solar-ridge', name: 'Solar Ridge', subtitle: 'Highland' }
    ]
  }
});

/** Private Room tab with size/map pickers, shareable code, cancel, and local practice. */
export const PrivateRoom = meta.story({
  args: {
    activeTab: 'private'
  }
});

/** Offline lobby with local practice available. */
export const OfflinePractice = meta.story({
  args: {
    activeTab: 'private',
    findMatchDisabled: true,
    privateDisabled: true,
    privateRoom: undefined
  }
});
