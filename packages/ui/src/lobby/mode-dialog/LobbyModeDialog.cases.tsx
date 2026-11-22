// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyModeDialog } from './LobbyModeDialog.tsx';

const MAPS = [
  { id: 'brave-river', name: 'Brave River', subtitle: 'Canyon' },
  { id: 'iron-dock', name: 'Iron Dock', subtitle: 'Harbor' }
] as const;

export default {
  /** Initial SSR state (closed before user opens the dialog). */
  closed: () => (
    <LobbyModeDialog
      activeTab="matchmaking"
      maps={MAPS}
      maxVetoes={2}
      open={false}
      selectedModes={['1x1', '2x2']}
      vetoedMapIds={['iron-dock']}
    />
  )
};
