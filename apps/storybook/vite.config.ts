// spec: docs/specs/ui/storybook.md#how-it-builds
// The Vite configuration Storybook's Vite builder loads before the framework preset runs. The plugins live here, not in
// `viteFinal`, so `storybook-solidjs-vite` finds a plugin named `solid` and does not add `vite-plugin-solid`, which emits
// Solid 1 code (ADR 0038). Solid 2 compiles through `@solidjs/vite-plugin` as in `apps/game` (ADR 0034); Tailwind v4
// builds `src/styles/global.css` and scans the packages' source (ADR 0037); Paraglide compiles `@botzin/i18n` (ADR 0033).
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import solid from '@solidjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import { paraglideOptions } from './i18n.ts';

export default defineConfig({
  // ui-sdk's setup: the app and `@ui-sdk/solid` share one copy of the core in development (ADR 0037).
  optimizeDeps: { exclude: ['@ui-sdk/core'] },
  plugins: [paraglideVitePlugin(paraglideOptions), solid(), tailwindcss()]
});
