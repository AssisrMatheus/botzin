// spec: docs/specs/ui/storybook.md#locale
// The Paraglide JS options this app compiles `@botzin/i18n` with, as `apps/game/i18n.mjs` does (ADR 0033: each app
// compiles the messages itself; an app never imports another app). Shared by the Vite plugin in `vite.config.ts` and the
// `generate` script (`bun ./i18n.ts`), which writes the output before `typecheck`, `lint` and `test` read it. The
// output, `__generated__/paraglide/`, is generated and git-ignored.
import { I18N_PROJECT } from '@botzin/i18n/project';
import { compile, type CompilerOptions } from '@inlang/paraglide-js';
import { fileURLToPath, URL } from 'node:url';

/**
 * The compiler options. The stories' locale comes only from the toolbar: `src/preview/locale.ts` overwrites
 * `getLocale` with the toolbar's value, so the runtime never reads the URL, a cookie or storage (`globalVariable`, then
 * `baseLocale` as the fallback). `outputStructure` is pinned so the dev server and `generate` write the same layout.
 */
export const paraglideOptions: CompilerOptions = {
  emitTsDeclarations: true,
  outdir: fileURLToPath(new URL('./__generated__/paraglide', import.meta.url)),
  outputStructure: 'message-modules',
  project: I18N_PROJECT,
  strategy: ['globalVariable', 'baseLocale']
};

if (import.meta.main) {
  await compile(paraglideOptions);
}
