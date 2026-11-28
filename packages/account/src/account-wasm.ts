// TypeScript shell bridge for `@botzin/account` (ADR 0007, INV-STRUCTURE-005, T-508).
// Instantiates `botzin_account.wasm` and exposes username/password validation, client Argon2id key
// derivation, and profile field sync checks.
// spec: docs/specs/networking/accounts.md#credentials

/** Loaded `@botzin/account` WebAssembly module API. */
export type AccountWasm = {
  /** Derives the 32-byte Argon2id client key encoded as unpadded base64url. */
  deriveClientKey: (username: string, password: string) => DeriveKeyResult;
  /** Returns `true` for device-only fields (`room`, `avatar.recovery`). */
  isDeviceOnlyField: (name: string) => boolean;
  /** Returns `true` when `name` is valid and synced to accounts. */
  isSyncedField: (name: string) => boolean;
  /** Discriminant for caller error narrowing. */
  readonly ok: true;
  /** Validates an e-mail address and returns its lowercase canonical form on success. */
  validateEmail: (email: string) => EmailValidation;
  /** Returns `true` when `name` matches `^[a-z0-9][a-z0-9._-]{0,63}$`. */
  validateFieldName: (name: string) => boolean;
  /** Validates a password against the 8..=128 Unicode scalar rule. */
  validatePassword: (password: string) => PasswordValidation;
  /** Validates a username and returns its lowercase canonical form on success. */
  validateUsername: (username: string) => UsernameValidation;
};

/** Failure reason for client key derivation. */
export type DeriveKeyFailureReason =
  | 'derive-failed'
  | 'invalid-character'
  | 'invalid-input'
  | 'too-long'
  | 'too-short';

/** Result of deriving the client Argon2id key in WASM. */
export type DeriveKeyResult =
  | { readonly key: string; readonly ok: true }
  | { readonly ok: false; readonly reason: DeriveKeyFailureReason };

/** Failure reason for e-mail validation. */
export type EmailFailureReason =
  'invalid-format' | 'invalid-input' | 'too-long';

/** Result of validating an e-mail address in WASM. */
export type EmailValidation =
  | { readonly canonical: string; readonly ok: true }
  | { readonly ok: false; readonly reason: EmailFailureReason };

/** Failure reason for password validation. */
export type PasswordFailureReason = 'invalid-input' | 'too-long' | 'too-short';

/** Result of validating a password in WASM. */
export type PasswordValidation =
  | { readonly ok: false; readonly reason: PasswordFailureReason }
  | { readonly ok: true };

/** Failure reason for username validation or key derivation. */
export type UsernameFailureReason =
  'invalid-character' | 'invalid-input' | 'too-long' | 'too-short';

/** Result of validating a username in WASM. */
export type UsernameValidation =
  | { readonly canonical: string; readonly ok: true }
  | { readonly ok: false; readonly reason: UsernameFailureReason };

/** Indicates that a WASM export returned something other than a number. */
export class BadReturnError extends Error {
  readonly code = 'bad-return' as const;
  readonly name = 'BadReturnError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} did not return a number`);
  }
}

/** Indicates that the module lacks an export the shell needs, or has the wrong kind. */
export class MissingExportError extends Error {
  readonly code = 'missing-export' as const;
  readonly name = 'MissingExportError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} is missing or has the wrong kind`);
  }
}

const STATUS_OK = 0;
const STATUS_TOO_SHORT = 1;
const STATUS_TOO_LONG = 2;
const STATUS_INVALID_CHAR = 3;
const STATUS_INVALID_INPUT = 4;
const STATUS_INVALID_FORMAT = 6;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Narrows an export to a numeric WASM function. */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** Calls one numeric export and verifies it returned a number. */
const callNumber = (
  exports: WebAssembly.Exports,
  name: string,
  ...args: number[]
): BadReturnError | MissingExportError | number => {
  const exported = exports[name];

  if (!isWasmFunction(exported)) {
    return new MissingExportError(name);
  }

  const result = exported(...args);

  return typeof result === 'number' ? result : new BadReturnError(name);
};

/** Maps a numeric FFI status code to a key-derivation failure reason. */
const mapDeriveReason = (code: number): DeriveKeyFailureReason => {
  switch (code) {
    case STATUS_INVALID_CHAR: {
      return 'invalid-character';
    }
    case STATUS_INVALID_INPUT: {
      return 'invalid-input';
    }
    case STATUS_TOO_LONG: {
      return 'too-long';
    }
    case STATUS_TOO_SHORT: {
      return 'too-short';
    }
    default: {
      return 'derive-failed';
    }
  }
};

/** Maps a numeric FFI status code to a username failure reason. */
const mapUsernameReason = (code: number): UsernameFailureReason => {
  switch (code) {
    case STATUS_INVALID_CHAR: {
      return 'invalid-character';
    }
    case STATUS_TOO_LONG: {
      return 'too-long';
    }
    case STATUS_TOO_SHORT: {
      return 'too-short';
    }
    default: {
      return 'invalid-input';
    }
  }
};

/** Maps a numeric FFI status code to an e-mail failure reason. */
const mapEmailReason = (code: number): EmailFailureReason => {
  switch (code) {
    case STATUS_INVALID_FORMAT: {
      return 'invalid-format';
    }
    case STATUS_TOO_LONG: {
      return 'too-long';
    }
    default: {
      return 'invalid-input';
    }
  }
};

/** Maps a numeric FFI status code to a password failure reason. */
const mapPasswordReason = (code: number): PasswordFailureReason => {
  switch (code) {
    case STATUS_TOO_LONG: {
      return 'too-long';
    }
    case STATUS_TOO_SHORT: {
      return 'too-short';
    }
    default: {
      return 'invalid-input';
    }
  }
};

/** Instantiates `@botzin/account` WASM from bytes and returns its typed API. */
export const loadAccountWasm = async (
  bytes: BufferSource
): Promise<AccountWasm | BadReturnError | MissingExportError> => {
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new MissingExportError('memory');
  }

  const requiredExports = [
    'botzin_account_input_buffer',
    'botzin_account_output_buffer',
    'botzin_account_output_len',
    'botzin_account_validate_username',
    'botzin_account_validate_email',
    'botzin_account_validate_password',
    'botzin_account_derive_key',
    'botzin_account_validate_field_name',
    'botzin_account_is_device_only_field',
    'botzin_account_is_synced_field'
  ];

  for (const name of requiredExports) {
    if (!isWasmFunction(exports[name])) {
      return new MissingExportError(name);
    }
  }

  /** Calls a numeric export or throws its typed error. */
  const must = (name: string, ...args: number[]): number => {
    const result = callNumber(exports, name, ...args);

    if (typeof result !== 'number') {
      throw result;
    }

    return result;
  };

  /** Copies UTF-8 bytes into the WASM input buffer and returns the byte length, or -1 if too large. */
  const stageString = (value: string): number => {
    const encoded = encoder.encode(value);
    const pointer = must('botzin_account_input_buffer', encoded.length);

    if (pointer === 0 && encoded.length > 0) {
      return -1;
    }

    if (encoded.length > 0) {
      new Uint8Array(memory.buffer, pointer, encoded.length).set(encoded);
    }

    return encoded.length;
  };

  /** Reads the UTF-8 string written into the WASM output buffer. */
  const readOutput = (): string => {
    const length = must('botzin_account_output_len');

    if (length === 0) {
      return '';
    }

    const pointer = must('botzin_account_output_buffer');

    return decoder.decode(new Uint8Array(memory.buffer, pointer, length));
  };

  return {
    /** Derives the 32-byte Argon2id client key encoded as unpadded base64url. */
    deriveClientKey: (username, password) => {
      const userBytes = encoder.encode(username);
      const passBytes = encoder.encode(password);
      const total = userBytes.length + passBytes.length;
      const pointer = must('botzin_account_input_buffer', total);

      if (pointer === 0 && total > 0) {
        return { ok: false, reason: 'invalid-input' };
      }

      if (total > 0) {
        const view = new Uint8Array(memory.buffer, pointer, total);

        view.set(userBytes, 0);
        view.set(passBytes, userBytes.length);
      }

      const status = must(
        'botzin_account_derive_key',
        userBytes.length,
        passBytes.length
      );

      if (status !== STATUS_OK) {
        return { ok: false, reason: mapDeriveReason(status) };
      }

      return { key: readOutput(), ok: true };
    },
    /** Returns `true` for device-only fields (`room`, `avatar.recovery`). */
    isDeviceOnlyField: (name) => {
      const length = stageString(name);

      return (
        length >= 0 && must('botzin_account_is_device_only_field', length) === 1
      );
    },
    /** Returns `true` when `name` is valid and synced to accounts. */
    isSyncedField: (name) => {
      const length = stageString(name);

      return (
        length >= 0 && must('botzin_account_is_synced_field', length) === 1
      );
    },
    ok: true as const,
    /** Validates an e-mail address and returns its lowercase canonical form on success. */
    validateEmail: (email) => {
      const length = stageString(email);

      if (length < 0) {
        return { ok: false, reason: 'too-long' };
      }

      const status = must('botzin_account_validate_email', length);

      return status === STATUS_OK
        ? { canonical: readOutput(), ok: true }
        : { ok: false, reason: mapEmailReason(status) };
    },
    /** Returns `true` when `name` matches `^[a-z0-9][a-z0-9._-]{0,63}$`. */
    validateFieldName: (name) => {
      const length = stageString(name);

      return (
        length >= 0 && must('botzin_account_validate_field_name', length) === 1
      );
    },
    /** Validates a password against the 8..=128 Unicode scalar rule. */
    validatePassword: (password) => {
      const length = stageString(password);

      if (length < 0) {
        return { ok: false, reason: 'too-long' };
      }

      const status = must('botzin_account_validate_password', length);

      return status === STATUS_OK
        ? { ok: true }
        : { ok: false, reason: mapPasswordReason(status) };
    },
    /** Validates a username and returns its lowercase canonical form on success. */
    validateUsername: (username) => {
      const length = stageString(username);

      if (length < 0) {
        return { ok: false, reason: 'too-long' };
      }

      const status = must('botzin_account_validate_username', length);

      return status === STATUS_OK
        ? { canonical: readOutput(), ok: true }
        : { ok: false, reason: mapUsernameReason(status) };
    }
  };
};
