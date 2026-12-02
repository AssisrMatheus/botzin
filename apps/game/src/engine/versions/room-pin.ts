// The saved room's client pin: what the page does when the saved room admission names a client other than the one the
// URL selects (versions.md, "Opening the game during a match"). A landing opens the latest client: the pin counts only
// while the room's match is in progress. `decideRoomPin` is pure; `resolveRoomPin` asks whether the match is live and
// fetches the published list only when the pin differs, with both reads passed in.

import { m } from '../../../__generated__/paraglide/messages.js';

/** What the page does with a saved room's client pin. */
export type RoomPinDecision =
  | {
      /** No redirect: the pin is the URL's client, the URL selects none, or the room has no match in progress. */
      readonly kind: 'stay';
    }
  | {
      /** The pin names a client that is no longer published: forget the admission and say why. */
      readonly kind: 'forget';
      readonly reason: string;
    }
  | {
      /** The published list could not be read: keep the admission, do not redirect, say why. */
      readonly kind: 'unavailable';
      readonly reason: string;
    }
  | {
      /** The room's match is in progress on a published client other than the URL's: redirect to it. */
      readonly kind: 'follow';
    };

/**
 * Decides from the pinned client, the client the URL selects, whether the room's match is in progress and the published
 * clients (undefined when they could not be read). A room without a live match never leaves the client the landing
 * selected, and a pin that could not be confirmed is never followed.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const decideRoomPin = (input: {
  readonly current: string | undefined;
  readonly live: boolean;
  readonly pinned: string;
  readonly published: readonly string[] | undefined;
}): RoomPinDecision => {
  if (
    !input.live ||
    input.current === undefined ||
    input.current === input.pinned
  ) {
    return { kind: 'stay' };
  }

  if (input.published === undefined) {
    return {
      kind: 'unavailable',
      reason: m.port_room_version_unavailable({ version: input.pinned })
    };
  }

  return input.published.includes(input.pinned)
    ? { kind: 'follow' }
    : {
        kind: 'forget',
        reason: m.port_room_version_retired({ version: input.pinned })
      };
};

/**
 * Runs `decideRoomPin`. An equal pin reads nothing; a differing one asks `confirmLive` whether the room's match is in
 * progress, and only a live match reads the published list through `fetchPublished`.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const resolveRoomPin = async (
  input: { readonly current: string | undefined; readonly pinned: string },
  confirmLive: () => Promise<boolean>,
  fetchPublished: () => Promise<readonly string[] | undefined>
): Promise<RoomPinDecision> =>
  input.current === undefined ||
  input.current === input.pinned ||
  !(await confirmLive())
    ? { kind: 'stay' }
    : decideRoomPin({
        ...input,
        live: true,
        published: await fetchPublished()
      });
