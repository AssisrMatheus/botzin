// Public entry point for `@botzin/account`.
// spec: docs/specs/networking/accounts.md#credentials

export {
  BadReturnError,
  MissingExportError,
  loadAccountWasm
} from './account-wasm.ts';

export type {
  AccountWasm,
  DeriveKeyFailureReason,
  DeriveKeyResult,
  EmailFailureReason,
  EmailValidation,
  PasswordFailureReason,
  PasswordValidation,
  UsernameFailureReason,
  UsernameValidation
} from './account-wasm.ts';
