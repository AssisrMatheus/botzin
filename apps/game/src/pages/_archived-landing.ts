import { parseMembership } from '../classic-network/membership.ts';
import {
  readPlayerKey,
  storedRoomAdmission
} from '../classic-network/player-profile.ts';
import {
  ACTIVE_MATCH_KEY,
  parseActiveMatch
} from '../engine/versions/active-match.ts';
import { BUILD_RELEASE } from '../engine/versions/build-versions.ts';
import { allowLeave } from '../shell/leave-guard.ts';

/** A damaged match record carries no version pin. Leave cleanup to the archived client's boot. */
const hasMatchRecord = (raw: null | string) => {
  try {
    return Boolean(raw && parseActiveMatch(JSON.parse(raw)));
  } catch {
    return false;
  }
};

/** Runs only on an archived public document, using the release that provided this script. */
// spec: docs/specs/game/i18n.md#routes
export const redirectArchivedLanding = (
  page: Parameters<typeof storedRoomAdmission>[0] & {
    location: Pick<Location, 'href' | 'replace'>;
  },
  stable = BUILD_RELEASE.client
) => {
  const url = new URL(page.location.href);
  const query = url.searchParams;
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (
    stable === 'dev' ||
    query.get('version') === stable ||
    ['match', 'lobby', 'demo', 'host'].some((key) => query.has(key)) ||
    ['r', 's', 'watch'].some((key) => fragment.has(key)) ||
    // A room in the lobby opens the latest client; only its match in progress keeps the archived one.
    parseMembership(storedRoomAdmission(page))?.launch ||
    hasMatchRecord(readPlayerKey(page, 'localStorage', ACTIVE_MATCH_KEY))
  )
    return;
  query.set('version', stable);
  allowLeave(() => {
    page.location.replace(url.href);
  });
};
