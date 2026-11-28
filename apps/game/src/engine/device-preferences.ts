// spec: docs/specs/ui/classic-menu.md#control-layout
import {
  readPlayerValue,
  writePlayerValue
} from '../classic-network/profile-storage.ts';
const DEFAULT_VOLUME = 25;
/**
 * Device preferences in percent. Volumes start at 25% (owner, 2026-11-27); the other defaults follow base/client/defaults.cs
 * and the browser's native resolution. `precision` is the port's own: the share of the mouse sensitivity kept while the
 * precision binding is held (owner, 2026-11-28: half by default).
 */
export const defaultPreferences = {
  gamma: 50,
  master: DEFAULT_VOLUME,
  music: DEFAULT_VOLUME,
  muted: false,
  precision: 50,
  resolution: 100,
  sensitivity: 100,
  sim: DEFAULT_VOLUME
};

/** One browser profile shared by the menu and its game devices. */
type Preferences = typeof defaultPreferences;
const key = 'botzin.classic.device.v1';
const subscribers = new Set<() => void>();

/** Discards malformed stored values individually. */
function read(): Preferences {
  const base = { ...defaultPreferences };
  try {
    const data: unknown = JSON.parse(readPlayerValue('device', key) ?? '{}');
    if (!data || typeof data !== 'object') return base;
    for (const field of [
      'gamma',
      'master',
      'music',
      'sim',
      'sensitivity',
      'precision',
      'resolution'
    ] as const) {
      const value: unknown = Reflect.get(data, field);
      const min =
        field === 'sensitivity' || field === 'precision'
          ? 10
          : field === 'resolution'
            ? 1
            : 0;
      if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= min &&
        value <= 100
      )
        base[field] = value;
    }
    base.muted = 'muted' in data && data.muted === true;
  } catch {
    /* Storage can be unavailable for this tab. */
  }
  return base;
}
let profile = read();
/** Switches from the legacy device defaults to the player acquired at boot. */
export function loadDevicePreferences() {
  profile = read();
  for (const listener of subscribers) listener();
}
/** Returns the current preference object without reading storage on a frame. */
export const devicePreferences = () => profile;
/** Watches device changes until the owner unmounts. */
export function watchPreferences(listener: () => void) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}
/** Publishes the new device values immediately, including when storage is unavailable. */
export function writePreferences(update: Partial<Preferences>) {
  profile = { ...profile, ...update };
  writePlayerValue('device', JSON.stringify(profile), key);
  for (const listener of subscribers) listener();
}
