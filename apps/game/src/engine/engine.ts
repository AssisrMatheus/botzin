// The engine's entry point (engine-and-scene.md). For now it holds the versions boot check alone (T-366); the engine
// facade grows around it when the match becomes a scene (T-370). The shell reaches it by dynamic import only
// (file-layout.md, "Import zones").

import type { PageDecision } from './versions/boot.ts';

import { bootVersions } from './versions/boot.ts';
import {
  ASSETS_BASE,
  BUILD_RELEASE,
  CLIENT_BASE
} from './versions/build-versions.ts';
import { fetchJson } from './versions/fetch-json.ts';
import { type BootCheckError, checkRelease } from './versions/release-check.ts';

// The shell reaches the boot check's notice through this module, its one dynamic import of the engine.
export { bootNotice } from './versions/boot.ts';

/** Reads a release document with the page's `fetch` (`versions/fetch-json.ts`: no HTTP cache, an HTTP error rejects). */
const readJson = (url: string) => fetchJson(url, fetch);

/**
 * The versions boot check, before the first scene: the release this page is (`checkRelease`), then the active-match
 * record (`bootVersions`), which may reload the page into the client a running match requires; on a reload the
 * returned promise never settles, so the page boots no further.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const runBootCheck = async (page: {
  readonly hash: string;
  readonly search: string;
}): Promise<BootCheckError | PageDecision> => {
  const release = await checkRelease(BUILD_RELEASE, {
    assetsBase: ASSETS_BASE,
    clientJsonUrl: new URL('client.json', document.baseURI).href,
    fetchJson: readJson
  });

  if (release !== undefined) {
    return release;
  }

  return bootVersions(BUILD_RELEASE, {
    clientBase: CLIENT_BASE,
    /** Reads the published-client list. */
    fetchReleases: () =>
      readJson(`${CLIENT_BASE.replace(/\/+$/u, '')}/releases.json`),
    hash: page.hash,
    /** Replaces the page with the required client. */
    reload: (url) => {
      location.replace(url);
    },
    search: page.search,
    storage: localStorage
  });
};
