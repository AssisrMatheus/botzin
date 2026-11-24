// The one seam between a game file's route and the URL a page fetches it from (asset-bundles.md, "Game files bundle").
// A route is the path the dev server answers below `/__dev/` (`dev-routes.mjs`: `bot01.ktx2.glb`, `sound/bgm/x.ogg`). The
// dev server, and a build without versions, read it there; a release build reads the same route, lower-cased, from the
// `game/files` bundle of the assets version it pins (`<assets base>/<assets>/game/files/<route>`, INV-RELEASE-002),
// which the static release stager (`stage-release.mjs`) fills with the bytes the dev server answers for that route.

import {
  ASSETS_BASE,
  assetsFolderUrl,
  BUILD_RELEASE
} from '../versions/build-versions.ts';
import { DEV } from '../versions/dated-version.ts';

/** The logical name of the bundle that mirrors the dev routes in an assets version. */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const GAME_FILES_BUNDLE = 'game/files';

/** Where the dev server answers the routes (`astro.config.mjs`). */
export const DEV_FILES_ROOT = '/__dev/';

/**
 * The folder URL, ending in `/`, that a build's game files are read from: the dev routes for the version `dev`, else the
 * pinned version's `game/files` bundle under the assets base.
 * @param assets the assets version the build pins (`BUILD_RELEASE.assets`)
 * @param assetsBase the assets base (`ASSETS_BASE`), already resolved against the page when relative
 * @returns the root
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const gameFilesRoot = (assets: string, assetsBase: string): string =>
  assets === DEV
    ? DEV_FILES_ROOT
    : `${assetsBase.replace(/\/+$/u, '')}/${assets}/${GAME_FILES_BUNDLE}/`;

/**
 * A route's URL under `root`. A released bundle stores every route lower-cased (static hosts are case-sensitive, and the
 * dev server finds a mission's `Rocks/Rock1` in the install's `rocks/` by ignoring case), so the route is lower-cased
 * there; the dev routes keep it as written.
 * @param root the root (`gameFilesRoot`)
 * @param route the route, with or without its leading slash
 * @returns the URL
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const gameFileUrlIn = (root: string, route: string): string => {
  const path = route.replace(/^\/+/u, '');

  return root === DEV_FILES_ROOT
    ? `${root}${path}`
    : `${root}${path.toLowerCase()}`;
};

/** Whether `url` names a game file under either root (`/__dev/…` or `…/game/files/…`), for parsers of shape URLs. */
export const GAME_FILE_PREFIX = String.raw`\/(?:__dev|game\/files)\/`;

/**
 * This build's root: an origin-relative or absolute assets base is taken as it is; a relative one resolves against the
 * page (`assetsFolderUrl`), where there is a page.
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const GAME_FILES_ROOT = gameFilesRoot(
  BUILD_RELEASE.assets,
  /^(?:\/|[a-z][\d+.a-z-]*:)/iu.test(ASSETS_BASE) || !('document' in globalThis)
    ? ASSETS_BASE
    : assetsFolderUrl(ASSETS_BASE, document.baseURI)
);

/**
 * The URL this build reads a game file's route from (`gameFileUrlIn` under `GAME_FILES_ROOT`).
 * @param route the route below the root (`sound/bgm/world_1.ogg`)
 * @returns the URL
 */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
export const gameFileUrl = (route: string): string =>
  gameFileUrlIn(GAME_FILES_ROOT, route);
