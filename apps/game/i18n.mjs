// The Paraglide JS options this app compiles `@botzin/i18n` with (ADR 0033), shared by the Vite plugin in
// `astro.config.mjs` (dev server and build) and by the `generate` script (`bun ./i18n.mjs`), which writes the same
// output before `typecheck`, `lint` and `test` read it. The output, `__generated__/paraglide/`, is generated and git-ignored.

import { I18N_PROJECT } from '@botzin/i18n/project';
import { compile } from '@inlang/paraglide-js';
import { fileURLToPath, URL } from 'node:url';

/**
 * The compiler options. The locale comes only from the page (owner rule, 2026-11-18: one page boundary reads the
 * URL), so the runtime never reads the URL, a cookie or storage itself: `globalVariable` holds what the page set
 * (the static page sets it while it is built, and `src/pages/_page-locale.ts` sets it again in the browser before any island hydrates), `baseLocale` is
 * the fallback. `outputStructure` is pinned: the Vite plugin's development default (`virtual-modules`) would rewrite
 * the same folder into another layout under a running typecheck, which then misses the per-message files.
 * @type {import('@inlang/paraglide-js').CompilerOptions}
 */
// spec: docs/specs/game/i18n.md#compiling-the-messages
export const paraglideOptions = {
  emitTsDeclarations: true,
  outdir: fileURLToPath(new URL('./__generated__/paraglide', import.meta.url)),
  outputStructure: 'message-modules',
  project: I18N_PROJECT,
  strategy: ['globalVariable', 'baseLocale']
};

if (import.meta.main) {
  await compile(paraglideOptions);
}
