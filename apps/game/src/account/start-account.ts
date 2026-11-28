// spec: docs/specs/networking/accounts.md#profile
import { reloadLocation } from '../shell/leave-guard.ts';
import { accountBase, createAccountApi } from './account-api.ts';
import { loadAccountCore } from './account-core.ts';
import { createAccountSession } from './account-session.ts';
import { bootAccount } from './profile-sync.ts';

/** How long the boot waits for the account service before starting on the local copy. */
const BOOT_TIMEOUT_MS = 2500;

/**
 * Starts the optional account for the leased profile, before anything reads the profile: a logged-in browser takes
 * the account's fields. Without the account core or the service the game starts as before.
 * @param profileId the leased profile id
 * @returns the account session, or undefined when the account core cannot load
 */
export const startAccount = async (profileId: string) => {
  const core = await loadAccountCore();
  if (!core) return undefined;
  const api = createAccountApi(accountBase());
  const initial = await bootAccount({
    api,
    profileId,
    storage: localStorage,
    synced: core.syncedField,
    timeoutMs: BOOT_TIMEOUT_MS
  });
  return createAccountSession({
    api,
    core,
    initial,
    profileId,
    reload: reloadLocation,
    storage: localStorage
  });
};
