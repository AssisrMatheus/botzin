// spec: docs/specs/networking/accounts.md#password-reset
// spec: docs/specs/networking/accounts.md#e-mail-verification

/** Runtime placeholders left in the generated templates for the Rust worker to substitute. */
export const PLACEHOLDERS = Object.freeze({
  /** Base URL of the pictures the account worker serves (`<site>/api/account/email/<version>`). */
  assets: '{{assets}}',
  /** The verify-email link's lifetime in hours. */
  hours: '{{hours}}',
  link: '{{link}}',
  /** The password-reset link's lifetime in minutes. */
  minutes: '{{minutes}}',
  username: '{{username}}'
});

/** The exact set of runtime placeholders permitted in generated output. */
export const ALLOWED_PLACEHOLDERS: ReadonlySet<string> = new Set(
  Object.values(PLACEHOLDERS)
);

const PLACEHOLDER_PATTERN = /\{\{[^}]+\}\}/g;

/** Returns every distinct `{{...}}` placeholder token present in a rendered string. */
export const extractPlaceholders = (content: string) =>
  new Set(content.match(PLACEHOLDER_PATTERN) ?? []);
