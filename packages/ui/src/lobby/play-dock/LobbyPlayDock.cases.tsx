// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyPlayDock } from './LobbyPlayDock.tsx';

export default {
  /** Idle with two modes selected. */
  idle: () => (
    <LobbyPlayDock queue={{ state: 'idle' }} selectedModes={['1x1', '2x2']} />
  ),
  /** Active queue search with live status and elapsed timer. */
  searching: () => (
    <LobbyPlayDock
      queue={{
        elapsedSeconds: 74,
        region: 'SA-East',
        state: 'searching',
        statusText: 'Expanding skill range'
      }}
      selectedModes={['2x2', '3x3']}
    />
  )
};
