// spec: docs/specs/networking/accounts.md#password-reset

/** Supported locales for rendered account e-mail templates. */
export const LOCALES = ['en', 'pt-BR'] as const;

/** A locale code for which static e-mail templates are generated. */
export type Locale = (typeof LOCALES)[number];
