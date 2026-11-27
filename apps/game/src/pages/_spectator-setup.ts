// spec: docs/specs/networking/classic-directory.md#live-spectators
import { BUILD_RELEASE } from '../engine/versions/build-versions.ts';
import { isVersion } from '../engine/versions/dated-version.ts';
import { readMatchParams } from '../scenes/match/resolve.ts';
import {
  matchParamsFromUrl,
  type PageParams,
  readPageParams
} from './_page-params.ts';

/** Constructs a seatless match from public scene settings. The network cannot supply controls or room credentials. */
export const spectatorSetup = (raw: string): PageParams | undefined => {
  let setup: unknown;
  try {
    setup = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    !setup ||
    typeof setup !== 'object' ||
    !('map' in setup) ||
    !('versions' in setup) ||
    !('setup' in setup)
  )
    return undefined;
  const page = { hash: '', search: '?match&preset=modern' };
  const params = readMatchParams({
    debug: matchParamsFromUrl(page).debug,
    map: setup.map,
    room: null,
    setup: setup.setup,
    type: 'type' in setup ? setup.type : undefined,
    versions: setup.versions
  });
  if (
    params instanceof Error ||
    params.versions.client !== BUILD_RELEASE.client ||
    params.versions.assets !== BUILD_RELEASE.assets ||
    !params.versions.sim ||
    !isVersion(params.versions.sim)
  )
    return undefined;
  return {
    ...readPageParams(page),
    match: { ...params, versions: { sim: params.versions.sim } }
  };
};
