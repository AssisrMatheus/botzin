// spec: docs/specs/ui/pre-match.md#layout
import { LobbyOverlay } from '@botzin/ui/lobby/overlay';
import { createSignal } from 'solid-js';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    activeDialog: null,
    bots: [
      { id: 'babyboy', label: 'G1 Babyboy', subtitle: 'Balanced' },
      { id: 'titan', label: 'G2 Titan', subtitle: 'Heavy' }
    ],
    customization: {
      botId: 'babyboy',
      idleId: 'ready',
      weaponId: 'single-cannon'
    },
    idles: [
      { id: 'ready', label: 'Combat Ready' },
      { id: 'salute', label: 'Salute' }
    ],
    incomingInvites: [
      {
        fromNickname: 'Volt',
        id: 'inv-1',
        maxPartySize: 3,
        modeLabel: '2x2',
        partySize: 2
      }
    ],
    maps: [
      { id: 'brave-river', name: 'Brave River', subtitle: 'Canyon' },
      { id: 'iron-dock', name: 'Iron Dock', subtitle: 'Harbor' }
    ],
    maxVetoes: 2,
    motd: {
      body: 'Season 1 ranked ladders are live.',
      title: 'Bulletin'
    },
    /** No-op story callback. */
    onLeaveParty: () => undefined,
    onlinePlayers: [{ id: 'u1', nickname: 'Volt', status: 'online' as const }],
    /** No-op story callback. */
    onNicknameChange: () => undefined,
    /** No-op story callback. */
    onPlayLocal: () => undefined,
    party: [{ id: 'p0', isLeader: true, nickname: 'AceBot' }],
    profile: {
      nickname: 'AceBot',
      points: 2450,
      rankTotal: 1200,
      worldRank: 14
    },
    queue: { state: 'idle' as const },
    selectedModes: ['1x1', '2x2'] as const,
    settings: {
      footIk: true,
      graphicsQuality: 'high' as const,
      masterVolume: 80,
      musicVolume: 55,
      positionalAudio: true,
      postProcessing: true,
      sfxVolume: 90,
      shadows: true
    },
    settingsOpen: false,
    vetoedMapIds: [],
    weapons: [
      { id: 'single-cannon', label: 'G1 Single Cannon' },
      { id: 'rocket', label: 'G1 Rocket Launcher' }
    ]
  },
  component: LobbyOverlay,
  parameters: { layout: 'fullscreen' },
  /** Draws the full transparent pre-match lobby landing overlay. */
  render: (args) => {
    const [settingsOpen, setSettingsOpen] = createSignal<boolean>();
    return (
      <LobbyOverlay
        {...args}
        class="w-[100cqw]"
        onSettingsOpenChange={setSettingsOpen}
        settingsOpen={settingsOpen() ?? args.settingsOpen}
      />
    );
  },
  title: 'Lobby/LobbyOverlay'
});

/** Idle landing overlay with open center over the transparent WebGPU scene. */
export const Idle = meta.story({});

/** Lobby mode dialog over the transparent overlay. */
export const ModesOpen = meta.story({ args: { activeDialog: 'modes' } });

/** Active queue search state with incoming invite hidden. */
export const Searching = meta.story({
  args: {
    incomingInvites: [],
    queue: {
      elapsedSeconds: 32,
      region: 'SA-East',
      state: 'searching' as const,
      statusText: 'Matching 2x2'
    }
  }
});
