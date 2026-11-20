// spec: docs/specs/ui/storybook.md#how-it-builds
// ADR 0038: Storybook 10 with `storybook-solidjs-vite` (Solid 2 renderer, docgen, components manifest), CSF Next.
// The Vite plugins live in `../vite.config.ts`, which the builder loads before the framework preset.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineMain } from 'storybook-solidjs-vite';

// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0043
// T-427: the released assets `asset-pack push` copies into this app's git-ignored `public/assets/` are served beside the
// preview at `/assets/` in `storybook dev` and copied into the built Storybook, the stories' default assets base
// (`src/preview/assets-base.ts`). A checkout without the folder builds and draws vector digits.
const PUBLIC_ASSETS = fileURLToPath(
  new URL('../public/assets', import.meta.url)
);

export default defineMain({
  addons: [
    '@storybook/addon-docs',
    '@storybook/addon-a11y',
    '@storybook/addon-mcp'
  ],
  // Nothing phones home (T-411): no telemetry, no crash reports, no "what's new" fetches. The scripts also pass
  // `--disable-telemetry`, and `dev` passes `--no-version-updates`.
  core: {
    disableTelemetry: true,
    disableWhatsNewNotifications: true,
    enableCrashReports: false
  },
  features: { componentsManifest: true },
  framework: { name: 'storybook-solidjs-vite', options: {} },
  staticDirs: existsSync(PUBLIC_ASSETS)
    ? [{ from: '../public/assets', to: '/assets' }]
    : [],
  stories: ['../src/stories/**/*.stories.@(ts|tsx)'],
  // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
  // T-427: the bundler's own files go to `_storybook/`, never `assets/`, where the released assets copied from
  // `public/assets/` land (the copy and Vite's writes raced on that folder: `EEXIST mkdir`). Set here because the
  // builder does not keep `build` from `vite.config.ts`. The game's Astro output writes to `_astro/`.
  /**
   * Moves the bundler's output folder away from `assets/`.
   * @param config Storybook's Vite configuration
   * @returns the configuration with `build.assetsDir` set
   */
  viteFinal: (config) => ({
    ...config,
    build: { ...config.build, assetsDir: '_storybook' }
  })
});
