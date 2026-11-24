// The offline part of a release build: bundles the offline worker (`../sw.ts`) into `pwa-sw.js` and writes the web
// app manifest and its icons into the client's folder. A build without a client version (`dev`) gets none of them, so
// it is never cached or installed. The site's root `sw.js` and `offline.json` are written later, over the staged
// site, by `tooling/pwa-stage`.

import type { AstroIntegration } from 'astro';

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

import { BACKDROP_CSS, iconPng } from './icon.ts';

/** The worker's file name in the client's folder; `tooling/pwa-stage` checks it is there. */
export const WORKER_FILE = 'pwa-sw.js';

/** The web app manifest's file name in the client's folder. */
export const MANIFEST_FILE = 'manifest.webmanifest';

/** The icons: file, size, purpose. */
export const ICONS = [
  { file: 'icons/icon-192.png', maskable: false, size: 192 },
  { file: 'icons/icon-512.png', maskable: false, size: 512 },
  { file: 'icons/maskable-512.png', maskable: true, size: 512 },
  { file: 'icons/apple-touch-icon.png', maskable: true, size: 180 }
] as const;

/**
 * The web app manifest. The app is the site, not one client version: its id, scope and start URL are the site root,
 * which serves the channel's client (versions.md, "Serving"), so an installed app follows releases. Icon paths are
 * relative to the manifest, in the client's folder.
 */
// spec: docs/specs/release/offline.md#installing
export const webAppManifest = (siteRoot: string, name: string) => ({
  background_color: BACKDROP_CSS,
  display: 'fullscreen',
  display_override: ['fullscreen', 'standalone'],
  icons: ICONS.filter(({ file }) => !file.includes('apple')).map(
    ({ file, maskable, size }) => ({
      purpose: maskable ? 'maskable' : 'any',
      sizes: `${String(size)}x${String(size)}`,
      src: file,
      type: 'image/png'
    })
  ),
  id: siteRoot,
  name,
  orientation: 'landscape',
  scope: siteRoot,
  short_name: name,
  start_url: siteRoot,
  theme_color: BACKDROP_CSS
});

/** Options of the integration. */
export type OfflineBuildOptions = {
  /** The app's name in the manifest. */
  readonly name: string;
  /** Whether this build declares a client version. */
  readonly release: boolean;
  /** The site root (`PUBLIC_BOTZIN_SITE_ROOT`, else `/`). */
  readonly siteRoot: string;
};

/** The Astro integration. */
// spec: docs/specs/release/offline.md#the-build
export const offlineBuild = (
  options: OfflineBuildOptions
): AstroIntegration => ({
  hooks: {
    /**
     * Writes the worker, the manifest and the icons into the build's output.
     * @param result Astro's build result
     * @param result.dir the output folder
     */
    'astro:build:done': async ({ dir }) => {
      if (!options.release) return;
      const out = fileURLToPath(dir);
      await build({
        build: {
          copyPublicDir: false,
          emptyOutDir: false,
          lib: {
            entry: fileURLToPath(new URL('../sw.ts', import.meta.url)),
            fileName: () => WORKER_FILE,
            formats: ['iife'],
            name: 'BotzinOfflineWorker'
          },
          minify: true,
          outDir: out,
          sourcemap: false,
          target: 'es2024'
        },
        configFile: false,
        logLevel: 'warn',
        publicDir: false
      });
      writeFileSync(
        new URL(MANIFEST_FILE, dir),
        `${JSON.stringify(webAppManifest(options.siteRoot, options.name), null, 2)}\n`
      );
      mkdirSync(new URL('icons/', dir), { recursive: true });
      for (const { file, maskable, size } of ICONS)
        writeFileSync(new URL(file, dir), iconPng(size, maskable));
    }
  },
  name: 'botzin-offline-build'
});
