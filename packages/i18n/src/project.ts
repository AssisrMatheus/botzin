// The inlang project this package holds, for the apps that compile it with Paraglide JS (ADR 0033). The package is
// source only: it ships messages and settings, never compiled output; each app runs the compiler through Vite and its
// own `generate` script (Paraglide's "each package compiles" monorepo pattern).

import { fileURLToPath } from 'node:url';

/** Absolute path of `project.inlang`, the directory Paraglide's `project` option names. */
// spec: docs/specs/game/i18n.md#messages
export const I18N_PROJECT = fileURLToPath(
  new URL('../project.inlang', import.meta.url)
);
