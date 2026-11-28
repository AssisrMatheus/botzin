// spec: docs/specs/networking/classic-directory.md#directory-and-room-membership
import {
  isPlayerName,
  MAX_PLAYER_NAME_CHARS
} from '../scenes/match/sim/match-setup.ts';
import { reloadLocation } from '../shell/leave-guard.ts';
import {
  createRoomSessionStore,
  existingMembershipKey,
  membershipKey
} from './tab.ts';

/** The local profile is leased exclusively for one active document per browser session. */
export type Lease = { id: string; release: () => void };
type Claim = (name: string, moved: () => void) => Promise<() => void>;
type StorageTab = { localStorage: Store; name: string; sessionStorage: Store };
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const PRIMARY_SLOT_KEY = 'botzin.player.slot.v1.1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** Only failed writes use this fallback. Each window keeps a separate copy. */
const unsaved = new WeakMap<StorageTab, Map<string, string>>();
const profiles = new WeakMap<StorageTab, string>();
let acquiring: Promise<string> | undefined;
const owners = new WeakMap<StorageTab, string>();
/** Listeners told about every durable profile write (the account sync, T-507). */
const writeListeners = new Set<(key: string) => void>();

// spec: docs/specs/networking/accounts.md#profile
/**
 * Calls `listener` with the full storage key after every `localStorage` write made through this module or
 * `profile-storage.ts`, so the optional account can follow every profile field, present and future.
 * @param listener receives `botzin.player.v1.<id>.<field>` and other durable keys
 * @returns the unsubscribe function
 */
export function onPlayerKeyWrite(listener: (key: string) => void) {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

/** Tells the listeners about one durable write. */
export function notifyPlayerKeyWrite(key: string) {
  for (const listener of writeListeners) listener(key);
}

/** Acquires the single exclusive session profile before any game, settings or menu consumers access storage. */
export function acquirePlayerProfile(onMoved: () => void): Promise<string> {
  acquiring ??= (async () => {
    const lease = await leasePlayerProfile(
      window,
      (name, moved) => tryLease(navigator.locks, name, moved),
      () => {
        acquiring = undefined;
        onMoved();
      }
    );
    window.addEventListener(
      'pagehide',
      () => {
        lease.release();
        acquiring = undefined;
      },
      { once: true }
    );
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) reloadLocation();
    });
    return lease.id;
  })().catch((error: unknown) => {
    acquiring = undefined;
    throw error;
  });
  return acquiring;
}

/** Uses the existing nickname for public chat without leasing or changing the player profile. */
export const spectatorNickname = (tab: StorageTab, fallback: string) => {
  const id = readPlayerKey(tab, 'localStorage', PRIMARY_SLOT_KEY);
  const saved =
    id &&
    readPlayerKey(tab, 'localStorage', 'botzin.player.v1.' + id + '.nickname');
  return (
    normalizedGuestNickname(saved ?? '') ??
    fallback + '-' + crypto.randomUUID().slice(-6)
  );
};

/** Reads this player's saved room without acquiring the profile or changing tab ownership. */
export const storedRoomAdmission = (tab: StorageTab) => {
  const id = readPlayerKey(tab, 'localStorage', PRIMARY_SLOT_KEY);
  const admission = id
    ? readPlayerKey(tab, 'localStorage', 'botzin.player.v1.' + id + '.room')
    : null;
  const legacy = existingMembershipKey(tab);
  return (
    admission ?? (legacy ? readPlayerKey(tab, 'sessionStorage', legacy) : null)
  );
};

/** Checks a copied match link before leasing the profile, so watching cannot displace another game. */
export const hasRoundSeat = async (
  tab: StorageTab,
  round: string,
  currentLaunch?: (id: string, token: string) => Promise<unknown>
) => {
  const raw = storedRoomAdmission(tab);
  try {
    const seat: unknown = JSON.parse(raw ?? 'null');
    if (
      !seat ||
      typeof seat !== 'object' ||
      !('token' in seat) ||
      typeof seat.token !== 'string' ||
      !('launch' in seat)
    )
      return false;
    if (seat.launch === round) return true;
    // A ready participant may have closed the lobby before it learned the launch ID.
    return (
      seat.launch === null &&
      'id' in seat &&
      typeof seat.id === 'string' &&
      (await currentLaunch?.(seat.id, seat.token)) === round
    );
  } catch {
    return false;
  }
};

/** Returns the active player profile UUID for this tab once leased, or undefined before acquisition. */
export function activePlayerProfileId(
  tab: StorageTab | undefined = typeof window === 'undefined'
    ? undefined
    : window
): string | undefined {
  return tab ? profiles.get(tab) : undefined;
}

/** Transfers the origin-wide lease and invalidates pending writes by its previous holder. */
export async function leasePlayerProfile(
  tab: StorageTab,
  claim: Claim,
  onMoved?: () => void
): Promise<Lease> {
  const owner = crypto.randomUUID();
  /** Disposes only this acquisition, including after a later same-page takeover. */
  const clear = () => {
    if (owners.get(tab) !== owner) return;
    owners.delete(tab);
    profiles.delete(tab);
  };
  const unlock = await claim(PRIMARY_SLOT_KEY, () => {
    clear();
    onMoved?.();
  });
  const sessionKey = membershipKey(tab);
  const previous = readPlayerKey(tab, 'localStorage', PRIMARY_SLOT_KEY);
  const id = previous && uuid.test(previous) ? previous : tab.name.slice(-36);
  writePlayerKey(tab, 'localStorage', PRIMARY_SLOT_KEY, id);
  writePlayerKey(tab, 'sessionStorage', sessionKey + '.slot', '1');
  profiles.set(tab, id);
  owners.set(tab, owner);
  writePlayerKey(tab, 'localStorage', PRIMARY_SLOT_KEY + '.owner', owner);
  return {
    id,
    /** Releases this document's lock and profile. */
    release() {
      clear();
      unlock();
    }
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

/** Shares the current admission with the next owner. An empty durable value masks legacy copies after leave. */
export function profileRoomStorage() {
  const legacy = createRoomSessionStore();
  const durable = playerStorageKey('room');
  if (!durable) return legacy;
  const owner = owners.get(window);
  const fence = PRIMARY_SLOT_KEY + '.owner';
  /** Checks ownership before changing the shared seat. */
  const owns = () =>
    activePlayerProfileId() !== undefined &&
    readPlayerKey(window, 'localStorage', fence) === owner;
  return {
    /** Migrates the current tab's legacy admission once. */
    getItem(key: string) {
      const saved = readPlayerKey(window, 'localStorage', durable);
      if (saved !== null) return saved || null;
      const previous = legacy.getItem(key);
      if (previous && owns())
        writePlayerKey(window, 'localStorage', durable, previous);
      return previous;
    },
    /** Invalidates the saved seat only for the current owner. */
    removeItem(key: string) {
      if (owns()) writePlayerKey(window, 'localStorage', durable, '');
      legacy.removeItem(key);
    },
    /** Old responses cannot overwrite the new document's credentials. */
    setItem(_key: string, value: string) {
      if (owns()) writePlayerKey(window, 'localStorage', durable, value);
    }
  };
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
  if (area === 'localStorage') notifyPlayerKeyWrite(key);
}

/** Atomically claims a browser-wide slot until the owning document releases it or closes. */
function tryLease(
  locks: LockManager,
  name: string,
  moved: () => void
): ReturnType<Claim> {
  return new Promise((resolve, reject) => {
    let granted = false;
    void locks
      .request(name, { steal: true }, (lock) => {
        if (!lock) {
          reject(new Error('Unable to acquire player session'));
          return;
        }
        return new Promise<void>((release) => {
          granted = true;
          resolve(release);
        });
      })
      .catch((error: unknown) => {
        if (granted) moved();
        else reject(error instanceof Error ? error : new Error(String(error)));
      });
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
