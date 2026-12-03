import solid from '@astrojs/solid-js';
import { classicDirectoryDev } from '@botzin/classic-directory/dev';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { createReadStream, existsSync, readFileSync, rmSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { loadEnv } from 'vite';

import { classicSignalingDev } from './classic-signaling.mjs';
import {
  devAssetsIndex,
  devFeatureManifest,
  devShapes,
  resolveDevRoute,
  textureVariantIndex
} from './dev-routes.mjs';
import { paraglideOptions } from './i18n.mjs';
import { offlineBuild } from './src/pwa/build/integration.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** This app's folder: Astro's project root, where its `.env` files live. */
const APP = fileURLToPath(new URL('./', import.meta.url));

/**
 * Serves the demo scene's and the match's inputs from `work/` and the built packages, in the dev server only, through the
 * allow-list in `dev-routes.mjs` (shared with the static release stager, `stage-release.mjs`). Release builds read the client’s pinned asset directory.
 * @returns {import('vite').Plugin} the plugin
 */
const devAssets = () => ({
  apply: 'serve',
  /**
   * Registers the allow-listed `/__dev/*` routes.
   * @param {import('vite').ViteDevServer} server the dev server
   */
  configureServer(server) {
    server.middlewares.use('/__dev', (request, response, next) => {
      const { pathname } = new URL(request.url ?? '/', 'http://localhost');
      const documents = {
        '/assets/dev/index.json': devAssetsIndex,
        '/assets/dev/shapes.json': devShapes,
        '/manifest.json': devFeatureManifest,
        // The reviewed-art tiers beside each texture and shape (`work/texture-contract.md`).
        '/texture-variants.json': textureVariantIndex
      };

      if (Object.hasOwn(documents, pathname)) {
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(documents[pathname]()));

        return;
      }

      const file = resolveDevRoute(pathname);

      if (file === undefined || !existsSync(file)) {
        next();

        return;
      }

      createReadStream(file).pipe(response);
    });
  },
  name: 'botzin-dev-assets'
});

/**
 * Serves and emits three's Basis transcoder and its Apache-2.0 licence.
 * @returns {import('vite').Plugin} the transcoder plugin
 */
const basisAssets = () => {
  const root = fileURLToPath(
    new URL('./node_modules/three/examples/jsm/libs/basis/', import.meta.url)
  );
  const files = {
    'basis_transcoder.js': `${root}basis_transcoder.js`,
    'basis_transcoder.wasm': `${root}basis_transcoder.wasm`,
    'LICENSE.txt': `${ROOT}apps/game/licenses/BASIS-LICENSE.txt`
  };
  return {
    /**
     * Serves transcoder files in development.
     * @param {import('vite').ViteDevServer} server the dev server
     */
    configureServer(server) {
      server.middlewares.use('/basis', (request, response, next) => {
        const name = (request.url ?? '').split('?')[0]?.replace(/^\//, '');
        const file =
          name === undefined || !Object.hasOwn(files, name)
            ? undefined
            : files[name];
        if (file === undefined) {
          next();
          return;
        }
        response.setHeader(
          'content-type',
          name.endsWith('.wasm') ? 'application/wasm' : 'text/plain'
        );
        createReadStream(file).pipe(response);
      });
    },
    /** Emits the installed transcoder and licence into production output. */
    generateBundle() {
      for (const [name, path] of Object.entries(files)) {
        this.emitFile({
          fileName: `basis/${name}`,
          source: readFileSync(path),
          type: 'asset'
        });
      }
    },
    name: 'botzin-basis-assets'
  };
};

/**
 * Drops the `/*! … *\/` comments the CSS minifier keeps (Tailwind's banner): a production build ships no comments.
 * @returns {import('vite').Plugin} the plugin
 */
const stripCssComments = () => ({
  apply: 'build',
  /**
   * Removes the kept comments from every emitted stylesheet.
   * @param {unknown} _options the output options
   * @param {Record<string, { fileName: string, source?: unknown, type: string }>} bundle the emitted files
   */
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (
        file.type === 'asset' &&
        file.fileName.endsWith('.css') &&
        typeof file.source === 'string'
      ) {
        file.source = file.source.replaceAll(/\/\*![\s\S]*?\*\/\s*/g, '');
      }
    }
  },
  name: 'botzin-strip-css-comments'
});

/**
 * The Astro command this config is evaluated for (`dev`, `build`, `preview`, …), from the command line.
 * @returns {string | undefined} the command
 */
const astroCommand = () =>
  process.argv.find((argument) =>
    ['build', 'check', 'dev', 'preview', 'sync'].includes(argument)
  );

/**
 * The `--mode` an Astro command line names, in either form (`--mode <m>` or `--mode=<m>`), or undefined for none. A
 * build with only one form read would load another mode's `.env` files, and so build at the root while its
 * `client.json` declares a version (T-366 Validation 5).
 * @param {readonly string[]} argv the command line
 * @returns {string | undefined} the mode
 */
// spec: docs/specs/release/versions.md#serving
const modeFromArguments = (argv) => {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';

    if (argument === '--mode') {
      return argv[index + 1];
    }

    if (argument.startsWith('--mode=')) {
      return argument.slice('--mode='.length);
    }
  }

  return undefined;
};

/**
 * The build's variables from the same sources and in the same order as `import.meta.env` (Vite's `loadEnv`: `.env`,
 * `.env.local`, `.env.<mode>`, `.env.<mode>.local`, then the process environment). Astro evaluates this config before
 * its env plugin copies those files into `process.env`, so reading `process.env` alone would miss a version set in
 * `.env.local` while `BUILD_RELEASE` saw it: the page would be built at the root while declaring a version (T-366
 * Validation 4).
 * @returns {Record<string, string>} the `PUBLIC_` variables
 */
const buildVariables = () => {
  const mode = modeFromArguments(process.argv);

  return loadEnv(mode ?? 'production', APP, 'PUBLIC_');
};

/**
 * A release build lives at `<client base>/<version>/` (versions.md, "Serving"), so its pages and assets are built
 * under that path; a build without a version (`dev`) stays at the root, and so does the dev server, which always
 * declares `dev` (`build-versions.ts` `buildValue`).
 * @returns {string} Astro's `base`
 */
// spec: docs/specs/release/versions.md#serving
const releaseBase = () => {
  if (astroCommand() === 'dev') {
    return '/';
  }

  const variables = buildVariables();
  const version = variables.PUBLIC_BOTZIN_CLIENT_VERSION;
  const clientBase = (variables.PUBLIC_BOTZIN_CLIENT_BASE || '/client').replace(
    /\/+$/u,
    ''
  );

  return version === undefined || version === ''
    ? '/'
    : `${clientBase}/${version}/`;
};

/**
 * The URL path the site's root is served at (`PUBLIC_BOTZIN_SITE_ROOT`, else `/`), ending in `/`: the installed app's
 * start and scope, where `tooling/pwa-stage` writes `sw.js` and `offline.json`.
 * @returns {string} the site root
 */
// spec: docs/specs/release/offline.md#installing
const siteRoot = () => {
  const root = buildVariables().PUBLIC_BOTZIN_SITE_ROOT || '/';
  return root.endsWith('/') ? root : `${root}/`;
};

// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// ADR 0043
/**
 * Keeps the app's released assets out of a release build. `public/assets/` (git-ignored, filled by `asset-pack push`,
 * T-427) is what the dev server and a build without versions read as their assets base; a release build reads the
 * assets version it pins from its configured base (INV-RELEASE-002), and a client version carries no original image
 * (versions.md, "The three versions"), so the folder Astro copied into the output is removed.
 * @param {boolean} release whether this build declares a client version
 * @returns {import('astro').AstroIntegration} the integration
 */
const releaseWithoutPublicAssets = (release) => ({
  hooks: {
    /**
     * Removes `<outDir>/assets/` from a release build.
     * @param {{ dir: URL }} options Astro's build result
     */
    'astro:build:done': ({ dir }) => {
      if (release) {
        rmSync(new URL('assets/', dir), { force: true, recursive: true });
      }
    }
  },
  name: 'botzin-release-without-public-assets'
});

/**
 * Sets the messages' locale in the browser before the shell's island hydrates: Astro imports `_page-locale.ts` ahead of
 * every island's component, so the page's `<html lang>` is the locale of the first message the shell renders.
 * @returns {import('astro').AstroIntegration} the integration
 */
// spec: docs/specs/game/i18n.md#the-page-locale-in-the-browser
// ADR 0041: the `before-hydration` script of ADR 0033 Decision 3, back with the island.
const pageLocale = () => ({
  hooks: {
    /**
     * Injects the page-locale module as a `before-hydration` script.
     * @param {{ injectScript: (stage: string, content: string) => void }} options Astro's setup options
     */
    'astro:config:setup': ({ injectScript }) => {
      injectScript('before-hydration', "import '/src/pages/_page-locale.ts';");
    }
  },
  name: 'botzin-page-locale'
});

export default defineConfig({
  base: releaseBase(),
  // spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
  // T-427, ADR 0043: the bundler's own files go to `_astro/` (Astro's default, stated so it never moves), never
  // `assets/`, where the released assets copied from `public/assets/` land; Storybook does the same with `_storybook/`.
  build: { assets: '_astro' },
  // spec: docs/specs/game/i18n.md#routes
  // Every page but `/` has a locale prefix (`/en/game/`, `/br/game/`); `/` is our own page (`src/pages/index.astro`),
  // which picks the visitor's language in the browser, so Astro's own redirect of `/` to the default locale stays off.
  i18n: {
    defaultLocale: 'en',
    locales: ['en', { codes: ['pt-BR'], path: 'br' }],
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: false }
  },
  // spec: docs/specs/game/shell.md#solid
  // Solid 2 through Astro's own integration (ADR 0041): `@astrojs/solid-js` 8 compiles with `@solidjs/vite-plugin` 3 in
  // `ssr` mode, so the shell is an island the page renders on the server and the browser hydrates.
  integrations: [
    solid(),
    pageLocale(),
    releaseWithoutPublicAssets(releaseBase() !== '/'),
    // spec: docs/specs/release/offline.md#the-build
    // A release build carries its offline worker, web app manifest and icons; `tooling/pwa-stage` adds the site root's
    // `sw.js` and `offline.json` over the staged site.
    offlineBuild({
      name: 'Botzin',
      release: releaseBase() !== '/',
      siteRoot: siteRoot()
    })
  ],
  site: process.env.BOTZIN_SITE_URL || undefined,
  vite: {
    // An external-content release builds only the shell, even alongside a populated public/assets.
    build: { copyPublicDir: !buildVariables().PUBLIC_BOTZIN_SIM_PAYLOAD_BASE },
    // Supply the local directory only to the dev server. A static release requires an explicit endpoint.
    define: {
      'import.meta.env.PUBLIC_BOTZIN_LAN_BROWSER_URL': JSON.stringify(
        buildVariables().PUBLIC_BOTZIN_LAN_BROWSER_URL ||
          'http://127.0.0.1:8790/'
      ),
      ...(astroCommand() === 'dev'
        ? {
            'import.meta.env.PUBLIC_BOTZIN_LOBBY_URL': JSON.stringify(
              loadEnv('development', APP, 'PUBLIC_').PUBLIC_BOTZIN_LOBBY_URL ||
                'ws://127.0.0.1:8788'
            )
          }
        : {})
    },
    // spec: docs/specs/ui/components.md#the-apps-global-stylesheet
    // ui-sdk's install step: the app and `@ui-sdk/solid` share one copy of `@ui-sdk/core` in development.
    optimizeDeps: { exclude: ['@ui-sdk/core'] },
    // spec: docs/specs/game/i18n.md#compiling-the-messages
    plugins: [
      classicDirectoryDev(),
      classicSignalingDev(),
      devAssets(),
      basisAssets(),
      stripCssComments(),
      paraglideVitePlugin(paraglideOptions),
      // spec: docs/specs/ui/components.md#the-apps-global-stylesheet
      // Tailwind v4 through its Vite plugin builds `src/styles/global.css` and scans `@botzin/ui`'s source (T-410).
      tailwindcss()
    ],
    // T-392: a released sim is served by `tooling/release serve` (no CORS headers), so the dev server answers `/sim/...`
    // from it on the page's own origin: `?sim=<version>` then loads it as a CDN would serve it.
    server: {
      proxy: {
        // spec: docs/specs/networking/accounts.md#routes
        // The optional account worker (`apps/accounts`, `wrangler dev` on 8789). When nothing listens, the page
        // reads the failed request as OFFLINE and plays as a guest.
        '^/api/account/': {
          changeOrigin: true,
          // The worker checks that a POST comes from its own origin: present the page's request as the worker's.
          headers: {
            origin: process.env.BOTZIN_ACCOUNTS_DEV || 'http://127.0.0.1:8789'
          },
          target: process.env.BOTZIN_ACCOUNTS_DEV || 'http://127.0.0.1:8789'
        },
        '^/sim/': {
          changeOrigin: true,
          target: process.env.BOTZIN_SIM_CDN || 'http://127.0.0.1:8765'
        }
      }
    },
    // A production build ships minified code without comments or source maps. Vite 8 drops comments from the page
    // bundles when minifying but bundles workers (`static-bvh.worker.ts`) on their own without that default, so they
    // kept three's licence header and `@__PURE__` annotations.
    worker: { rolldownOptions: { output: { comments: false } } }
  }
});
