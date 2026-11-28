// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import { notifyPlayerKeyWrite, playerStorageKey } from './player-profile.ts';

/** Migrates existing device-wide preferences into a player's namespace on the first read. */
export function readPlayerValue(
  field: string,
  legacyKey?: string
): null | string {
  try {
    const key = playerStorageKey(field);
    const existing = key ? localStorage.getItem(key) : null;
    if (existing !== null || !legacyKey) return existing;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy !== null && key) writePlayerValue(field, legacy);
    return legacy;
  } catch {
    return null;
  }
}

/** Saves one profile field. A browser with storage disabled can still use the current in-memory menu. */
export function writePlayerValue(
  field: string,
  value: string,
  legacyKey?: string
) {
  try {
    const key = playerStorageKey(field) ?? legacyKey;
    if (!key) return false;
    localStorage.setItem(key, value);
    notifyPlayerKeyWrite(key);
    return true;
  } catch {
    return false;
  }
}
