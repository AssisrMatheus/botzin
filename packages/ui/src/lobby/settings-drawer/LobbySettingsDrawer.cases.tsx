// spec: docs/specs/ui/testing.md#server-rendering
import { LobbySettingsDrawer } from './LobbySettingsDrawer.tsx';

const SETTINGS = {
  footIk: true,
  graphicsQuality: 'high' as const,
  masterVolume: 80,
  musicVolume: 55,
  positionalAudio: true,
  postProcessing: true,
  sfxVolume: 90,
  shadows: true
};

export default {
  /** Initial SSR state (closed before user opens the drawer). */
  closed: () => <LobbySettingsDrawer open={false} value={SETTINGS} />
};
