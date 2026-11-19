// spec: docs/specs/ui/storybook.md#how-it-builds
// ADR 0038: Storybook 10 with `storybook-solidjs-vite` (Solid 2 renderer, docgen, components manifest), CSF Next.
// The Vite plugins live in `../vite.config.ts`, which the builder loads before the framework preset.
import { defineMain } from 'storybook-solidjs-vite';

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
  stories: ['../src/stories/**/*.stories.@(ts|tsx)']
});
