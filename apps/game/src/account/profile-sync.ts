// spec: docs/specs/networking/accounts.md#profile
/**
 * Keeps the player profile and the optional account in step. The account owns every field under the profile's
 * storage namespace (`botzin.player.v1.<id>.`), present and future, except the device-only ones the account core
 * names; the page never lists fields by hand. Logging in or booting with a session writes the account's fields over the
 * local ones; while logged in, every local write is sent back as a PATCH.
 */
import type { AccountApi, AccountFields } from './account-api.ts';

/** Which profile fields belong to the account (the account core's rule). */
export type SyncedField = (field: string) => boolean;

/** The part of `Storage` the sync uses (`localStorage` in the page, a map in tests). */
export type SyncStorage = Pick<
  Storage,
  'getItem' | 'key' | 'length' | 'removeItem' | 'setItem'
>;

/** The username of the account this browser is logged in to; absent for a guest. */
export const ACCOUNT_USER_KEY = 'botzin.account.v1.user';
/** Field names changed while logged in and not yet acknowledged by the service (a JSON array). */
const DIRTY_KEY = 'botzin.account.v1.dirty';
/** How long local writes gather before one PATCH. */
const FLUSH_DELAY_MS = 1500;

/** The storage prefix of one profile's fields. */
export const profilePrefix = (profileId: string) =>
  `botzin.player.v1.${profileId}.`;

/** Reads a storage value; denied storage reads as absent. */
const read = (storage: SyncStorage, key: string) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};

/** Writes a storage value; denied or full storage is ignored (the in-memory game keeps going). */
const write = (storage: SyncStorage, key: string, value: null | string) => {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // The page keeps its in-memory state.
  }
};

/** Every storage key, or none where storage is denied. */
const storageKeys = (storage: SyncStorage) => {
  try {
    return Array.from({ length: storage.length }, (_, index) =>
      storage.key(index)
    ).filter((key) => key !== null);
  } catch {
    return [];
  }
};

/**
 * Reads the profile's synced fields.
 * @param storage the profile's storage
 * @param profileId the leased profile id
 * @param synced the account core's field rule
 * @returns field name to stored string
 */
export const readProfileFields = (
  storage: SyncStorage,
  profileId: string,
  synced: SyncedField
): AccountFields => {
  const prefix = profilePrefix(profileId);
  const fields: Record<string, string> = {};
  for (const key of storageKeys(storage)) {
    if (!key.startsWith(prefix)) continue;
    const field = key.slice(prefix.length);
    const value = read(storage, key);
    if (value !== null && synced(field)) fields[field] = value;
  }
  return fields;
};

/**
 * Makes the profile hold exactly the account's synced fields: every one is written, and every synced local field the
 * account lacks is removed. Device-only fields stay.
 * @param storage the profile's storage
 * @param profileId the leased profile id
 * @param fields the account's fields
 * @param synced the account core's field rule
 */
export const applyAccountFields = (
  storage: SyncStorage,
  profileId: string,
  fields: AccountFields,
  synced: SyncedField
) => {
  const prefix = profilePrefix(profileId);
  for (const field of Object.keys(
    readProfileFields(storage, profileId, synced)
  ))
    if (!Object.hasOwn(fields, field)) write(storage, prefix + field, null);
  for (const [field, value] of Object.entries(fields))
    if (synced(field)) write(storage, prefix + field, value);
  write(storage, DIRTY_KEY, null);
};

/** The username this browser is logged in to, if any. */
export const loggedInUser = (storage: SyncStorage) =>
  read(storage, ACCOUNT_USER_KEY) ?? undefined;

/** Records the logged-in username, or clears it (and the unsent changes) on logout. */
export const setLoggedInUser = (
  storage: SyncStorage,
  username: string | undefined
) => {
  write(storage, ACCOUNT_USER_KEY, username ?? null);
  if (username === undefined) write(storage, DIRTY_KEY, null);
};

/** Reads the unsent field names. */
const dirtyFields = (storage: SyncStorage) => {
  try {
    const value: unknown = JSON.parse(read(storage, DIRTY_KEY) ?? '[]');
    return new Set(
      Array.isArray(value)
        ? value.filter((field) => typeof field === 'string')
        : []
    );
  } catch {
    return new Set<string>();
  }
};

/**
 * Sends the unsent changes: each dirty field's current value, or its removal.
 * @returns `ok`, `unauthorized` (the session ended) or `offline`
 */
const flushDirty = async (
  api: AccountApi,
  storage: SyncStorage,
  profileId: string,
  timeoutMs?: number
) => {
  const dirty = dirtyFields(storage);
  if (dirty.size === 0) return 'ok' as const;
  const prefix = profilePrefix(profileId);
  const set: Record<string, string> = {};
  const remove: string[] = [];
  for (const field of dirty) {
    const value = read(storage, prefix + field);
    if (value === null) remove.push(field);
    else set[field] = value;
  }
  const result = await api.patchProfile(set, remove, timeoutMs);
  if (result.kind === 'unauthorized') return 'unauthorized' as const;
  if (result.kind !== 'ok') return 'offline' as const;
  // Fields written again while the request ran stay dirty.
  const after = dirtyFields(storage);
  for (const field of dirty) {
    const value = read(storage, prefix + field);
    if (value === (set[field] ?? null)) after.delete(field);
  }
  write(storage, DIRTY_KEY, after.size ? JSON.stringify([...after]) : null);
  return 'ok' as const;
};

/** What the boot found: a guest, a member whose profile now matches the account, or a member left on the local copy. */
export type BootAccount =
  | { readonly kind: 'guest' }
  | { readonly kind: 'member'; readonly username: string }
  | { readonly kind: 'member-offline'; readonly username: string };

/**
 * Runs before anything reads the profile. A logged-in browser first sends its unsent changes, then takes the
 * account's fields. A session the service refuses turns the browser back into a guest; a service that does not
 * answer in time leaves the local copy.
 * @param options the client, storage, leased profile, field rule and time limit
 * @param options.api the account client
 * @param options.profileId the leased profile id
 * @param options.storage the profile storage
 * @param options.synced the account core's field rule
 * @param options.timeoutMs how long each request may take
 * @returns the account state for the menu
 */
export const bootAccount = async (options: {
  readonly api: AccountApi;
  readonly profileId: string;
  readonly storage: SyncStorage;
  readonly synced: SyncedField;
  readonly timeoutMs: number;
}): Promise<BootAccount> => {
  const { api, profileId, storage, synced, timeoutMs } = options;
  const username = loggedInUser(storage);
  if (username === undefined) return { kind: 'guest' };
  const flushed = await flushDirty(api, storage, profileId, timeoutMs);
  if (flushed === 'unauthorized') {
    setLoggedInUser(storage, undefined);
    return { kind: 'guest' };
  }
  if (flushed === 'offline') return { kind: 'member-offline', username };
  const result = await api.profile(timeoutMs);
  if (result.kind === 'unauthorized') {
    setLoggedInUser(storage, undefined);
    return { kind: 'guest' };
  }
  if (result.kind !== 'ok') return { kind: 'member-offline', username };
  applyAccountFields(storage, profileId, result.value.fields, synced);
  return { kind: 'member', username };
};

/**
 * Follows local writes while logged in and sends them, gathered, as PATCH requests.
 * @param options the client, storage, leased profile, field rule, write subscription and the session-ended callback
 * @param options.api the account client
 * @param options.onSignedOut called when the service ends the session
 * @param options.profileId the leased profile id
 * @param options.storage the profile storage
 * @param options.subscribe subscribes to profile writes
 * @param options.synced the account core's field rule
 * @returns the stop function
 */
export const followProfileWrites = (options: {
  readonly api: AccountApi;
  readonly onSignedOut: () => void;
  readonly profileId: string;
  readonly storage: SyncStorage;
  readonly subscribe: (listener: (key: string) => void) => () => void;
  readonly synced: SyncedField;
}) => {
  const { api, onSignedOut, profileId, storage, synced } = options;
  const prefix = profilePrefix(profileId);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flushing = false;
  /** Sends what is dirty unless a request is already running or nobody is logged in. */
  const flush = async () => {
    timer = undefined;
    if (flushing || loggedInUser(storage) === undefined) return;
    flushing = true;
    try {
      const result = await flushDirty(api, storage, profileId);
      if (result === 'unauthorized') {
        setLoggedInUser(storage, undefined);
        onSignedOut();
      } else if (result === 'ok' && dirtyFields(storage).size) schedule();
    } finally {
      flushing = false;
    }
  };
  /** Gathers writes for a short while before one request. */
  const schedule = () => {
    timer ??= setTimeout(() => {
      void flush();
    }, FLUSH_DELAY_MS);
  };
  const unsubscribe = options.subscribe((key) => {
    if (!key.startsWith(prefix) || loggedInUser(storage) === undefined) return;
    const field = key.slice(prefix.length);
    if (!synced(field)) return;
    const dirty = dirtyFields(storage);
    dirty.add(field);
    write(storage, DIRTY_KEY, JSON.stringify([...dirty]));
    schedule();
  });
  /** A reconnected browser sends what it gathered offline. */
  const online = () => {
    schedule();
  };
  globalThis.addEventListener('online', online);
  if (dirtyFields(storage).size) schedule();
  return () => {
    unsubscribe();
    clearTimeout(timer);
    globalThis.removeEventListener('online', online);
  };
};
