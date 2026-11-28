// spec: docs/specs/networking/accounts.md#credentials
import {
  type AccountWasm,
  loadAccountWasm
} from '@botzin/account/account-wasm';
import wasmUrl from '@botzin/account/botzin_account.wasm?url';

/** The Rust account core's rules, as the shell calls them (`@botzin/account`, T-508). */
export type AccountCore = {
  /** Derives the base64url client key the service checks; the password itself never leaves the browser. */
  readonly deriveKey: (username: string, password: string) => string;
  /** Whether a profile field belongs to the account (false for device-only fields). */
  readonly syncedField: (field: string) => boolean;
  /** Whether an e-mail address passes the account rule. */
  readonly validEmail: (email: string) => boolean;
  /** Whether a password passes the account rules. */
  readonly validPassword: (password: string) => boolean;
  /** Whether a username passes the account rules. */
  readonly validUsername: (username: string) => boolean;
};

/**
 * Loads the Rust account core and adapts it to the shell's calls.
 * @param load fetches and instantiates the module (the page's `@botzin/account` WASM by default)
 * @returns the core, or undefined when the module cannot load (the game then runs without accounts)
 */
export const loadAccountCore = async (
  load: () => Promise<AccountWasm | Error> = async () => {
    const response = await fetch(wasmUrl);
    return loadAccountWasm(await response.arrayBuffer());
  }
): Promise<AccountCore | undefined> => {
  let wasm: AccountWasm | Error;
  try {
    wasm = await load();
  } catch {
    return undefined;
  }
  if (wasm instanceof Error) return undefined;
  return {
    /** A failed derivation sends an empty key, which the service refuses like a wrong password. */
    deriveKey: (username, password) => {
      const result = wasm.deriveClientKey(username, password);
      return result.ok ? result.key : '';
    },
    /** Asks the core whether a field belongs to the account. */
    syncedField: (field) => wasm.isSyncedField(field),
    /** Asks the core whether an e-mail address passes the account rule. */
    validEmail: (email) => wasm.validateEmail(email).ok,
    /** Checks a password against the core rule. */
    validPassword: (password) => wasm.validatePassword(password).ok,
    /** Checks a username against the core rule. */
    validUsername: (username) => wasm.validateUsername(username).ok
  };
};
