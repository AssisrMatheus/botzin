// `client.json`: this build's declaration (client version, assets pin, ABI), written at build time from the same
// constants the build runs on (`engine/versions/build-versions.ts`); the release tool's `client` command requires it
// and checks it against what it is asked to publish (versions.md, "Release files").

import type { APIRoute } from 'astro';

import {
  baseMismatch,
  BUILD_RELEASE,
  CLIENT_BASE
} from '../engine/versions/build-versions.ts';

/** The declaration as JSON; a build whose base does not fit it fails here, at build time, rather than ship. */
// spec: docs/specs/release/versions.md#release-files
// spec: docs/specs/release/versions.md#serving
export const GET: APIRoute = () => {
  const mismatch = baseMismatch(
    BUILD_RELEASE.client,
    CLIENT_BASE,
    import.meta.env.BASE_URL
  );

  if (mismatch !== undefined) {
    throw new Error(`client.json: ${mismatch}`);
  }

  return new Response(JSON.stringify(BUILD_RELEASE), {
    headers: { 'Content-Type': 'application/json' }
  });
};
