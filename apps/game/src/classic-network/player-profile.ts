// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
import {
  isPlayerName,
  MAX_PLAYER_NAME_CHARS
} from '../scenes/match/sim/match-setup.ts';
import { membershipKey } from './tab.ts';

type Claim = (name: string) => Promise<(() => void) | undefined>;
/** The local slot is leased for one document and its UUID names the durable player data. */
type Lease = { id: string; release: () => void };
type StorageTab = { localStorage: Store; name: string; sessionStorage: Store };
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const slotKey = 'botzin.player.slot.v1.';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** Only failed writes use this fallback. Each window keeps a separate copy. */
const unsaved = new WeakMap<StorageTab, Map<string, string>>();
const profiles = new WeakMap<StorageTab, string>();
let acquiring: Promise<string> | undefined;

/** Acquires one profile before any game, settings or menu consumers read or write browser storage. */
export function acquirePlayerProfile(): Promise<string> {
  acquiring ??= (async () => {
    const lease = await leasePlayerProfile(window, (name) =>
      tryLease(navigator.locks, name)
    );
    window.addEventListener(
      'pagehide',
      () => {
        lease.release();
      },
      { once: true }
    );
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) window.location.reload();
    });
    return lease.id;
  })();
  return acquiring;
}

/** Picks this tab's previous slot first, then the first free slot in stable order. */
export async function leasePlayerProfile(
  tab: StorageTab,
  claim?: Claim
): Promise<Lease> {
  const membership = membershipKey(tab);
  const remembered = Number(
    readPlayerKey(tab, 'sessionStorage', membership + '.slot')
  );
  if (claim) {
    /** Reads or creates the stable UUID only while this tab exclusively owns this slot. */
    const take = async (slot: number) => {
      const key = slotKey + String(slot);
      const release = await claim(key);
      if (!release) return undefined;
      const sessionKey = membershipKey(tab);
      const previous = readPlayerKey(tab, 'localStorage', key);
      const id =
        previous && uuid.test(previous) ? previous : tab.name.slice(-36);
      writePlayerKey(tab, 'localStorage', key, id);
      writePlayerKey(tab, 'sessionStorage', sessionKey + '.slot', String(slot));
      profiles.set(tab, id);
      return { id, release };
    };
    try {
      if (Number.isSafeInteger(remembered) && remembered > 0) {
        const previous = await take(remembered);
        if (previous) return previous;
        // A copied browsing context cannot reuse the live room bearer or legacy guest credential.
        tab.name = '';
      }
      for (let slot = 1; ; slot++) {
        if (slot === remembered) continue;
        const lease = await take(slot);
        if (lease) return lease;
      }
    } catch {
      // If a privacy policy blocks Web Locks, keep isolated tab-scoped data without claiming a shared slot.
    }
  }
  membershipKey(tab);
  const id = tab.name.slice(-36);
  profiles.set(tab, id);
  return {
    id,
    /** An isolated fallback profile holds no lock. */
    release: () => undefined
  };
}

/** Looks up a legacy session value when a profile has yet to store the corresponding durable field. */
export function playerIdentityValue(
  tab: StorageTab,
  field: string,
  legacy: string,
  fresh: () => string,
  valid: (value: string) => boolean
) {
  const key = playerStorageKey(field, tab);
  const saved = key && readPlayerKey(tab, 'localStorage', key);
  if (saved && valid(saved)) return saved;
  const old = readPlayerKey(tab, 'sessionStorage', legacy);
  const value = old && valid(old) ? old : fresh();
  if (key) writePlayerKey(tab, 'localStorage', key, value);
  writePlayerKey(tab, 'sessionStorage', legacy, value);
  return value;
}

/** Returns a profile-specific key once the per-document startup lease has resolved. */
export function playerStorageKey(
  field: string,
  tab: StorageTab | undefined = typeof window === 'undefined'
    ? undefined
    : window
) {
  const active = tab && profiles.get(tab);
  return active === undefined
    ? undefined
    : 'botzin.player.v1.' + active + '.' + field;
}

/** Storage access itself can be denied by the browser, including when reading the window property. */
export function readPlayerKey(
  tab: StorageTab,
  area: 'localStorage' | 'sessionStorage',
  key: string
) {
  const pending = unsaved.get(tab)?.get(area + ':' + key);
  if (pending !== undefined) return pending;
  try {
    return tab[area].getItem(key);
  } catch {
    return null;
  }
}

/** Private browsing or exhausted quota leaves the current in-memory profile usable. */
export function writePlayerKey(
  tab: StorageTab,
  area: 'localStorage' | 'sessionStorage',
  key: string,
  value: string
) {
  try {
    tab[area].setItem(key, value);
    unsaved.get(tab)?.delete(area + ':' + key);
  } catch {
    let fallback = unsaved.get(tab);
    if (!fallback) {
      fallback = new Map();
      unsaved.set(tab, fallback);
    }
    fallback.set(area + ':' + key, value);
  }
}

/** Atomically claims a browser-wide slot until the owning document releases it or closes. */
function tryLease(locks: LockManager, name: string): ReturnType<Claim> {
  return new Promise((resolve, reject) => {
    void locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(undefined);
          return;
        }
        return new Promise<void>((release) => {
          resolve(release);
        });
      })
      .catch(reject);
  });
}

/** Restores the same localized display name after reopening a durable profile. */
export const guestNickname = (tab: StorageTab, prefix: string) =>
  playerIdentityValue(
    tab,
    'nickname',
    membershipKey(tab) + '.nickname',
    () => prefix + '-' + (profiles.get(tab) ?? tab.name).slice(-6),
    (value) => normalizedGuestNickname(value) === value
  );

/** Validates the trimmed nickname against both sim character and directory transport bounds. */
export function normalizedGuestNickname(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length <= MAX_PLAYER_NAME_CHARS && isPlayerName(trimmed)
    ? trimmed
    : undefined;
}

/** Saves an accepted nickname on this player and mirrors it for same-tab session recovery. */
export function setGuestNickname(tab: StorageTab, value: string): boolean {
  const name = normalizedGuestNickname(value);
  if (!name) return false;
  const key = playerStorageKey('nickname', tab);
  if (key) writePlayerKey(tab, 'localStorage', key, name);
  writePlayerKey(tab, 'sessionStorage', membershipKey(tab) + '.nickname', name);
  return true;
}
