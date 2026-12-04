// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyOverlay } from './LobbyOverlay.tsx';

export default {
  /** Idle landing overlay with open center over the transparent WebGPU lineup. */
  idle: () => (
    <LobbyOverlay
      activeDialog={null}
      bots={[{ id: 'babyboy', label: 'G1 Babyboy' }]}
      customization={{ botId: 'babyboy', idleId: 'ready', weaponId: null }}
      idles={[{ id: 'ready', label: 'Combat Ready' }]}
      incomingInvites={[]}
      maps={[{ id: 'brave-river', name: 'Brave River' }]}
      maxVetoes={2}
      motd={{ body: 'Season 1 live now.' }}
      onlinePlayers={[]}
      profile={{ nickname: 'AceBot', points: 1620, worldRank: 19 }}
      queue={{ state: 'idle' }}
      selectedModes={['1x1', '2x2']}
      settings={{
        footIk: true,
        graphicsQuality: 'high',
        masterVolume: 80,
        musicVolume: 60,
        positionalAudio: true,
        postProcessing: true,
        sfxVolume: 85,
        shadows: true
      }}
      settingsOpen={false}
      vetoedMapIds={[]}
    />
  )
};
