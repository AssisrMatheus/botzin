// spec: docs/specs/networking/accounts.md#progression
/**
 * The logged-in account's standing (ADR 0062): fetched from the account service, kept in a signal for the menu, and
 * cached in storage so the menu still shows the last known badge, level and points when the service is down. The
 * cache only decides how things look; the room directory enforces the room gate from a ticket the account service
 * signs, never from this value (ADR 0062, section 5).
 */
import type { Accessor } from 'solid-js';

import { createSignal } from 'solid-js';

import type { AccountApi, Standing } from './account-api.ts';
import type { SyncStorage } from './profile-sync.ts';

import { standing as readStanding } from './account-api.ts';

/** Storage key of the cached standing: `{ user, standing }` as JSON. */
export const STANDING_KEY = 'botzin.account.v1.standing';

/** How long one standing request may take before the cached value stays. */
const STANDING_TIMEOUT_MS = 4000;

/**
 * Reads the cached standing of `user`; a cache written for another account, or a malformed one, reads as absent.
 * @param storage the page storage
 * @param user the logged-in username
 * @returns the cached standing, or undefined
 */
export const cachedStanding = (
  storage: Pick<SyncStorage, 'getItem'>,
  user: string
): Standing | undefined => {
  try {
    const raw = storage.getItem(STANDING_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return undefined;
    const entry = parsed as Record<string, unknown>;
    if (
      entry.user !== user ||
      !entry.standing ||
      typeof entry.standing !== 'object'
    )
      return undefined;
    return readStanding(entry.standing as Record<string, unknown>);
  } catch {
    return undefined;
  }
};

/** Writes or clears the cache; denied storage is ignored. */
const writeCache = (
  storage: SyncStorage,
  user: string | undefined,
  value: Standing | undefined
) => {
  try {
    if (user === undefined || value === undefined)
      storage.removeItem(STANDING_KEY);
    else
      storage.setItem(STANDING_KEY, JSON.stringify({ standing: value, user }));
  } catch {
    // The in-memory standing still holds.
  }
};

/**
 * Follows the logged-in account's standing.
 * @param options the client, the logged-in user signal and the storage
 * @param options.api the account client
 * @param options.storage the page storage
 * @param options.user the logged-in username, undefined for a guest
 * @returns the standing signal (undefined for a guest or before anything is known) and a refresh, which the session
 *   calls whenever the logged-in user changes and after a match report
 */
export const createStanding = (options: {
  readonly api: Pick<AccountApi, 'progression'>;
  readonly storage: SyncStorage;
  readonly user: Accessor<string | undefined>;
}) => {
  const { api, storage, user } = options;
  const initialUser = user();
  const [current, setCurrent] = createSignal<Standing | undefined>(
    initialUser === undefined ? undefined : cachedStanding(storage, initialUser)
  );
  /**
   * Asks the service for the current standing; offline or refused answers keep the last known value.
   * @returns the standing after the refresh
   */
  const refresh = async () => {
    const name = user();
    if (name === undefined) {
      setCurrent(undefined);
      writeCache(storage, undefined, undefined);
      return undefined;
    }
    if (current() === undefined) setCurrent(cachedStanding(storage, name));
    const result = await api.progression(STANDING_TIMEOUT_MS);
    if (user() !== name) return current();
    if (result.kind === 'ok') {
      setCurrent(result.value);
      writeCache(storage, name, result.value);
    } else if (result.kind === 'unauthorized') {
      setCurrent(undefined);
      writeCache(storage, undefined, undefined);
    }
    return current();
  };
  /** Reads the standing (tracked). */
  const read = (): Standing | undefined => current();
  return { refresh, standing: read };
};
