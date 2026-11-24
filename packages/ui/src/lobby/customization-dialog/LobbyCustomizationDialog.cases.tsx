// spec: docs/specs/ui/testing.md#server-rendering
import { LobbyCustomizationDialog } from './LobbyCustomizationDialog.tsx';

const BOTS = [
  { id: 'babyboy', label: 'G1 Babyboy', subtitle: 'Balanced' },
  { id: 'titan', label: 'G2 Titan', subtitle: 'Heavy' }
] as const;

const IDLES = [
  { id: 'ready', label: 'Combat Ready' },
  { id: 'salute', label: 'Salute' }
] as const;

const WEAPONS = [
  { id: 'single-cannon', label: 'G1 Single Cannon' },
  { id: 'rocket', label: 'G1 Rocket Launcher' }
] as const;

export default {
  /** Initial SSR state (closed before user opens the dialog). */
  closed: () => (
    <LobbyCustomizationDialog
      bots={BOTS}
      idles={IDLES}
      open={false}
      value={{ botId: 'babyboy', idleId: 'ready', weaponId: null }}
      weapons={WEAPONS}
    />
  )
};
