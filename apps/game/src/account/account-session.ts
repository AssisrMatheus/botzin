// spec: docs/specs/networking/accounts.md#profile
/**
 * The optional account as the menu sees it: who is logged in, and the login, register and logout flows. The rules
 * (usernames, passwords, the client key, which fields sync) come from the Rust account core; this module only moves
 * data between the core, the service and the profile storage (INV-STRUCTURE-005).
 */
import { createSignal } from 'solid-js';

import type {
  AccountApi,
  AccountFields,
  AccountResult
} from './account-api.ts';
import type { AccountCore } from './account-core.ts';

import { onPlayerKeyWrite } from '../classic-network/player-profile.ts';
import {
  applyAccountFields,
  type BootAccount,
  followProfileWrites,
  readProfileFields,
  setLoggedInUser,
  type SyncStorage
} from './profile-sync.ts';
import { createStanding } from './standing.ts';

/** The tab already chose guest play on the login screen (the screen does not open again on reload). */
const GUEST_CHOSEN_KEY = 'botzin.account.v1.guest';

/** Why a login or register attempt failed, for a localized message. */
export type AccountFailure =
  | 'expired'
  | 'invalid'
  | 'invalid_email'
  | 'offline'
  | 'taken'
  | 'throttled'
  | 'turnstile'
  | 'unavailable'
  | 'unknown'
  | 'unverified'
  | 'wrong';

/** The outcome of a login or register attempt. */
export type AccountOutcome =
  | { readonly kind: 'failed'; readonly reason: AccountFailure }
  | { readonly kind: 'ok' };

/** Names an error answer of the service ([routes](docs/specs/networking/accounts.md#routes)). */
const errorReason = (status: number, code: string): AccountFailure => {
  if (code === 'email_unverified') return 'unverified';
  if (status === 409) return 'taken';
  if (status === 410) return 'expired';
  if (status === 503) return 'unavailable';
  if (code === 'turnstile_failed') return 'turnstile';
  if (code === 'invalid_email') return 'invalid_email';
  if (status === 400) return 'invalid';
  return 'unknown';
};

/** Lets the browser paint the busy state before the key derivation holds the main thread. */
const nextPaint = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 50);
  });

/** Whether this tab already chose guest play. */
export const guestChosen = (session: Pick<Storage, 'getItem'>) => {
  try {
    return session.getItem(GUEST_CHOSEN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Remembers for this tab that the player chose guest play. */
export const chooseGuest = (session: Pick<Storage, 'setItem'>) => {
  try {
    session.setItem(GUEST_CHOSEN_KEY, '1');
  } catch {
    // The login screen may open again after a reload.
  }
};

/**
 * Creates the account session for one leased profile.
 * @param options the client, the core, the storage, the profile, the boot result and the page reload
 * @param options.api the account client
 * @param options.core the Rust account core
 * @param options.initial what the boot found
 * @param options.profileId the leased profile id
 * @param options.reload reloads the page after a login
 * @param options.storage the profile storage
 * @returns the logged-in username signal and the flows
 */
export const createAccountSession = (options: {
  readonly api: AccountApi;
  readonly core: AccountCore;
  readonly initial: BootAccount;
  readonly profileId: string;
  readonly reload: () => void;
  readonly storage: SyncStorage;
}) => {
  const { api, core, profileId, storage } = options;
  const [user, setUser] = createSignal<string | undefined>(
    options.initial.kind === 'guest' ? undefined : options.initial.username
  );
  // spec: docs/specs/networking/accounts.md#progression
  const progress = createStanding({ api, storage, user });
  void progress.refresh();
  const stop = followProfileWrites({
    api,
    /** The service ended the session: the player is a guest again. */
    onSignedOut: () => {
      setUser(undefined);
      void progress.refresh();
    },
    profileId,
    storage,
    subscribe: onPlayerKeyWrite,
    synced: core.syncedField
  });
  /** Turns a refused or failed request into a failure reason. */
  const failure = (result: AccountResult<unknown>): AccountOutcome => ({
    kind: 'failed',
    reason:
      result.kind === 'offline'
        ? 'offline'
        : result.kind === 'throttled'
          ? 'throttled'
          : result.kind === 'unauthorized'
            ? 'wrong'
            : result.kind === 'error'
              ? errorReason(result.status, result.code)
              : 'unknown'
  });
  /** What a successful login or verification does: the account's fields replace the local ones, then the page reloads. */
  const signedIn = (
    result: AccountResult<{ fields: AccountFields; user: string }>
  ): AccountOutcome => {
    if (result.kind !== 'ok') return failure(result);
    applyAccountFields(
      storage,
      profileId,
      result.value.fields,
      core.syncedField
    );
    setLoggedInUser(storage, result.value.user);
    options.reload();
    return { kind: 'ok' };
  };
  return {
    // spec: docs/specs/networking/accounts.md#password-reset
    /**
     * Asks for a reset e-mail. Success says only that the request was taken, never whether the account exists.
     * @returns the outcome
     */
    forgot: async (
      username: string,
      locale: string,
      turnstile?: string
    ): Promise<AccountOutcome> => {
      if (!core.validUsername(username))
        return { kind: 'failed', reason: 'invalid' };
      const result = await api.forgot(username, locale, turnstile);
      return result.kind === 'ok' ? { kind: 'ok' } : failure(result);
    },
    /** Whether the account service answers (the login screen shows OFFLINE otherwise). */
    health: async () => (await api.health(4000)).kind === 'ok',
    /**
     * Logs in. The account's fields replace every local field, then the page reloads so everything reads them.
     * @returns the outcome; on success the page is already reloading
     */
    login: async (
      username: string,
      password: string,
      remember: boolean,
      locale: string,
      turnstile?: string
    ): Promise<AccountOutcome> => {
      if (!core.validUsername(username) || !core.validPassword(password))
        return { kind: 'failed', reason: 'invalid' };
      await nextPaint();
      const key = core.deriveKey(username, password);
      const result = await api.login(
        username,
        key,
        remember,
        locale,
        turnstile
      );
      return signedIn(result);
    },
    /**
     * Ends the session; the local copy stays as a guest profile. Without the service nothing changes, so the
     * session never outlives a logout the player saw succeed.
     * @returns whether the player is now a guest
     */
    logout: async () => {
      const result = await api.logout();
      if (result.kind === 'offline') return false;
      setLoggedInUser(storage, undefined);
      setUser(undefined);
      void progress.refresh();
      return true;
    },
    /** Reads one page of the live ranking (50 rows from `offset`). */
    ranking: (offset: number) => api.ranking(offset),
    /** Reads the ranking page holding this account, with its place and next badge; 401 for a guest. */
    rankingAround: () => api.rankingAround(),
    /** Asks the service for the standing again (after a match report); offline keeps the last known value. */
    refreshStanding: progress.refresh,
    /**
     * Creates an unverified account that starts from this guest's whole profile. The service mails a link; the
     * player stays a guest (no session, no profile switch, no standing) until they open it.
     * @returns the outcome
     */
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    register: async (
      username: string,
      password: string,
      remember: boolean,
      extra: {
        readonly email: string;
        readonly locale: string;
        readonly turnstile?: string;
      }
    ): Promise<AccountOutcome> => {
      if (!core.validUsername(username) || !core.validPassword(password))
        return { kind: 'failed', reason: 'invalid' };
      if (!core.validEmail(extra.email))
        return { kind: 'failed', reason: 'invalid_email' };
      await nextPaint();
      const key = core.deriveKey(username, password);
      const result = await api.register(
        username,
        key,
        remember,
        readProfileFields(storage, profileId, core.syncedField),
        extra
      );
      return result.kind === 'ok' ? { kind: 'ok' } : failure(result);
    },
    /**
     * Sets a new password from a reset link; the player then logs in with it.
     * @returns the outcome
     */
    reset: async (
      token: string,
      username: string,
      password: string
    ): Promise<AccountOutcome> => {
      if (!core.validPassword(password))
        return { kind: 'failed', reason: 'invalid' };
      await nextPaint();
      const result = await api.reset(token, core.deriveKey(username, password));
      return result.kind === 'ok' ? { kind: 'ok' } : failure(result);
    },
    /**
     * Reads which username a reset link is for.
     * @returns the username, or the failure
     */
    resetUsername: async (
      token: string
    ): Promise<AccountFailure | { readonly username: string }> => {
      const result = await api.resetCheck(token);
      if (result.kind === 'ok') return { username: result.value };
      const failed = failure(result);
      return failed.kind === 'failed' ? failed.reason : 'unknown';
    },
    /** The committed standing and pending awards (ADR 0062); undefined for a guest or before anything is known. */
    standing: progress.standing,
    /** Stops following profile writes. */
    stop,
    /** The logged-in username, or undefined for a guest. */
    user,
    /** Whether a username and password pass the core's rules. */
    valid: (username: string, password: string) =>
      core.validUsername(username) && core.validPassword(password),
    /** Whether an e-mail address passes the account rule. */
    validEmail: (email: string) => core.validEmail(email),
    /** Whether a username passes the account rule. */
    validUsername: (username: string) => core.validUsername(username),
    // spec: docs/specs/networking/accounts.md#e-mail-verification
    /**
     * Opens a verification link: on success does exactly what a login does.
     * @returns the outcome; on success the page is already reloading; a refused link is `expired`
     */
    verify: async (token: string): Promise<AccountOutcome> =>
      signedIn(await api.verify(token))
  };
};

/** The account session the menu receives. */
export type AccountSession = ReturnType<typeof createAccountSession>;
