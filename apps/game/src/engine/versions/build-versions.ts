// The versions compiled into this build (versions.md, "The three versions", "Release files"): the client version, the
// one assets version it pins (INV-RELEASE-002) and the layouts it reads and writes. A release build takes them from
// `PUBLIC_BOTZIN_CLIENT_VERSION` and `PUBLIC_BOTZIN_ASSETS_VERSION` (`.env.example`); a development build, or a build
// without them, is `dev` for all three ("dev fits only dev"). `client.json` (`pages/client.json.ts`) is written from
// the same values, so the declaration and the build cannot disagree.

import type { ClientRelease } from './release-files.ts';

import { FRAME_LAYOUT, WRITABLE_INPUT_LAYOUTS } from './abi.ts';
import { DEV } from './compatibility.ts';

/**
 * A build-time version, or `dev`: always `dev` in the dev server (`devServer`), and `dev` when the build has none or an
 * empty one (versions.md, "When versions do not fit": "A development build uses the version `dev` for all three").
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const buildValue = (value: unknown, devServer: boolean): string =>
  devServer || typeof value !== 'string' || value.length === 0 ? DEV : value;

/** The build environment the declaration reads: `import.meta.env` in the app, any object of this shape in a test. */
export type BuildEnv = {
  /** True in the dev server (Vite's `import.meta.env.DEV`). */
  readonly DEV: boolean;
  /** The assets version a release build pins (`.env.example`). */
  readonly PUBLIC_BOTZIN_ASSETS_VERSION?: unknown;
  /** The client version a release build declares (`.env.example`). */
  readonly PUBLIC_BOTZIN_CLIENT_VERSION?: unknown;
};

/**
 * A build's declaration from its environment, pure: the frame and input layouts this code reads, and the client
 * version and assets pin from `env`, both `dev` in the dev server or without them (T-366 escalation: the call site of
 * `buildValue` is tested through this function).
 */
// spec: docs/specs/release/versions.md#release-files
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const buildRelease = (env: BuildEnv): ClientRelease =>
  Object.freeze({
    abi: Object.freeze({
      frame: Object.freeze([FRAME_LAYOUT]),
      input: WRITABLE_INPUT_LAYOUTS
    }),
    assets: buildValue(env.PUBLIC_BOTZIN_ASSETS_VERSION, env.DEV),
    client: buildValue(env.PUBLIC_BOTZIN_CLIENT_VERSION, env.DEV)
  });

/** This build's declaration: what `<client base>/<client>/client.json` holds. */
// spec: docs/specs/release/versions.md#release-files
export const BUILD_RELEASE: ClientRelease = buildRelease(import.meta.env);

/**
 * A base from the build configuration, or `fallback` when the build has none, an empty one (`.env.example` lists the
 * variables empty) or a non-string: the client never hard-codes a CDN path (versions.md, "Serving").
 */
// spec: docs/specs/release/versions.md#serving
export const baseValue = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.length > 0 ? value : fallback;

/**
 * The client base every client version is served under (`<client base>/<version>/`, one origin for all of them):
 * `PUBLIC_BOTZIN_CLIENT_BASE`, else `/client`, the local CDN's layout (`tooling/release serve`).
 */
// spec: docs/specs/release/versions.md#serving
export const CLIENT_BASE = baseValue(
  import.meta.env.PUBLIC_BOTZIN_CLIENT_BASE,
  '/client'
);

/**
 * Why a build's base does not fit its declaration, or `undefined` when it does: a release build is served at
 * `<client base>/<client>/` and a development build at the root (versions.md, "Serving"). A mismatch would publish a
 * client whose page loads its scripts from the wrong folder and never boots (T-366 Validation 4).
 */
// spec: docs/specs/release/versions.md#serving
export const baseMismatch = (
  client: string,
  clientBase: string,
  baseUrl: string
): string | undefined => {
  const expected =
    client === DEV ? '/' : `${clientBase.replace(/\/+$/u, '')}/${client}/`;

  return baseUrl === expected
    ? undefined
    : `client ${client} is built at ${baseUrl}, but is served at ${expected}`;
};

/** Resolves an exported subtree below the configured CDN base, or uses its local route. */
const contentFolder = (
  base: unknown,
  folder: string,
  fallback: string
): string =>
  typeof base === 'string' && base.trim() !== ''
    ? `${base.trim().replace(/\/+$/u, '')}/${folder}`
    : fallback;

/**
 * The assets base a build configures: `PUBLIC_BOTZIN_ASSETS_BASE`, else `/assets`, which is both the app's own
 * git-ignored `public/assets/` folder that `asset-pack push` fills (T-427, ADR 0043) and the local CDN's layout
 * (`tooling/release serve`). The one place the variable is read; moving the folder to a CDN is a change of the variable.
 */
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// spec: docs/specs/release/versions.md#serving
export const assetsBaseOf = (env: {
  readonly PUBLIC_ASSETS_BASE_URL?: unknown;
  readonly PUBLIC_BOTZIN_ASSETS_BASE?: unknown;
}): string =>
  baseValue(
    env.PUBLIC_BOTZIN_ASSETS_BASE,
    contentFolder(env.PUBLIC_ASSETS_BASE_URL, 'assets', '/assets')
  );

/** This build's assets base (`assetsBaseOf` of the build's environment). */
// spec: docs/specs/release/versions.md#serving
export const ASSETS_BASE = assetsBaseOf({
  PUBLIC_ASSETS_BASE_URL: import.meta.env.PUBLIC_ASSETS_BASE_URL,
  PUBLIC_BOTZIN_ASSETS_BASE: import.meta.env.PUBLIC_BOTZIN_ASSETS_BASE
});

/**
 * The assets base as an absolute folder URL, ending in `/`: an origin-relative or relative base resolves against the
 * page, so a page opened by a LAN address reads that address, never a hard-coded loopback; an absolute base (another
 * origin, a CDN) is taken as it is.
 * @param base the configured base (`ASSETS_BASE`)
 * @param pageUrl the page's base URL (`document.baseURI`)
 * @returns the folder URL
 */
// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
export const assetsFolderUrl = (base: string, pageUrl: string): string => {
  const href = new URL(base, pageUrl).href;
  return href.endsWith('/') ? href : `${href}/`;
};

/** The sim base: `PUBLIC_BOTZIN_SIM_BASE`, else `/sim`, the local CDN's layout (`tooling/release serve`). */
// spec: docs/specs/release/versions.md#serving
export const SIM_BASE = baseValue(
  import.meta.env.PUBLIC_BOTZIN_SIM_BASE,
  '/sim'
);

/** Origin for immutable sim payloads when the app hosts the version metadata separately. */
export const SIM_PAYLOAD_BASE = baseValue(
  import.meta.env.PUBLIC_BOTZIN_SIM_PAYLOAD_BASE,
  contentFolder(import.meta.env.PUBLIC_ASSETS_BASE_URL, 'sim', SIM_BASE)
);

/**
 * The sim a page's match runs when its URL names none (`?sim=`): `PUBLIC_BOTZIN_SIM_VERSION`, the sim version a static
 * release was staged with and whose `clients` list this build (`stage-release.mjs`); `dev` in the dev server or in a
 * build without one. A released client never runs the `dev` sim (`simFits`), so a release build sets it.
 */
// spec: docs/specs/release/versions.md#static-release-staging
export const DEFAULT_SIM = buildValue(
  import.meta.env.PUBLIC_BOTZIN_SIM_VERSION,
  import.meta.env.DEV
);

/** Where the dev server serves its assets index: `<base>/dev/index.json` (versions.md, "Local now, CDN later"). */
const DEV_ASSETS_ROUTE = '/__dev/assets';

/**
 * The assets base a development server checks at boot, or `undefined` outside it: the dev server serves the working
 * tree's assets index under `/__dev/assets/dev/` (`astro.config.mjs`), so a page there checks it like a released index.
 * A build made without versions is `dev` too but has no dev server behind it, so only Vite's `DEV` decides.
 */
// spec: docs/specs/release/versions.md#local-now-cdn-later
export const devAssetsBase = (
  env: Pick<BuildEnv, 'DEV'>
): string | undefined => (env.DEV ? DEV_ASSETS_ROUTE : undefined);

/** This page's dev assets base (`devAssetsBase` of the build's environment). */
// spec: docs/specs/release/versions.md#local-now-cdn-later
export const DEV_ASSETS_BASE = devAssetsBase(import.meta.env);
