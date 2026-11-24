// spec: docs/specs/ui/testing.md#server-rendering
import { LobbySettingsButton } from './LobbySettingsButton.tsx';

export default {
  /** A compact trigger for a dialog header. */
  compact: () => (
    <LobbySettingsButton class="" compact onOpen={() => undefined} />
  )
};
