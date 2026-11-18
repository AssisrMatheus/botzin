// What a released build checks before anything runs (versions.md, "When versions do not fit"): the `client.json`
// served beside the page declares this build (the same client, assets pin and ABI), and the pinned assets index exists
// and names the pinned version; otherwise "the page cannot draw". A development build (`dev`) has neither file to check:
// the dev server serves the working tree. The reads are passed in, so the rules are tested without a network.

import type { ClientRelease } from './release-files.ts';

import { parseAssetsIndex } from '../assets/manifest.ts';
import { DEV } from './compatibility.ts';
import { parseClientRelease, ReleaseFileError } from './release-files.ts';

/** The reads the check needs: a JSON document by URL (it may reject), and where the two documents are. */
export type ReleaseCheckIo = {
  /** The assets base, the folder holding one folder per assets version. */
  readonly assetsBase: string;
  /** The URL of the `client.json` beside the page. */
  readonly clientJsonUrl: string;
  /** Reads a JSON document; rejects when it cannot. */
  readonly fetchJson: (url: string) => Promise<unknown>;
};

/** A release whose served files do not match the build, or an assets pin that cannot be read. */
export class BootCheckError extends Error {
  override name = 'BootCheckError';
}

/** Whether two ABI lists hold the same layouts in the same order. */
const sameList = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** Checks a released build's served declaration and its pinned assets index; undefined when both hold. */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const checkRelease = async (
  build: ClientRelease,
  io: ReleaseCheckIo
): Promise<BootCheckError | undefined> => {
  if (build.client === DEV) {
    return undefined;
  }

  try {
    const served = parseClientRelease(await io.fetchJson(io.clientJsonUrl));

    if (served instanceof ReleaseFileError) {
      return new BootCheckError(`client.json: ${served.message}`);
    }

    if (
      served.client !== build.client ||
      served.assets !== build.assets ||
      !sameList(served.abi.frame, build.abi.frame) ||
      !sameList(served.abi.input, build.abi.input)
    ) {
      return new BootCheckError(
        `client.json declares client ${served.client} with assets ${served.assets}; this build is client ${build.client} with assets ${build.assets}`
      );
    }

    const index = parseAssetsIndex(
      await io.fetchJson(
        `${io.assetsBase.replace(/\/+$/u, '')}/${build.assets}/index.json`
      )
    );

    if (index instanceof Error) {
      return new BootCheckError(
        `assets ${build.assets} index: ${index.message}`
      );
    }

    if (index.assets !== build.assets) {
      return new BootCheckError(
        `assets index names ${index.assets}; this build pins ${build.assets}`
      );
    }

    return undefined;
  } catch (error) {
    return new BootCheckError(
      error instanceof Error ? error.message : String(error)
    );
  }
};
