// The saved room's client pin: what the page does when the saved room admission names a client other than the one the
// URL selects (versions.md, "Opening the game during a match"). `decideRoomPin` is pure; `resolveRoomPin` fetches the
// published list only when the pin differs, with the fetch passed in.

/** What the page does with a saved room's client pin. */
export type RoomPinDecision =
  | {
      /** No redirect: the pin is the URL's client, or the URL selects none. */
      readonly kind: 'stay';
    }
  | {
      /** The pin is published and differs from the URL's client: redirect to it. */
      readonly kind: 'follow';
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
    };

/**
 * Decides from the pinned client, the client the URL selects and the published clients (undefined when they could not
 * be read). Never follows a pin it could not confirm.
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const decideRoomPin = (input: {
  readonly current: string | undefined;
  readonly pinned: string;
  readonly published: readonly string[] | undefined;
}): RoomPinDecision => {
  if (input.current === undefined || input.current === input.pinned) {
    return { kind: 'stay' };
  }

  if (input.published === undefined) {
    return {
      kind: 'unavailable',
      reason: `your saved room needs client ${input.pinned}, and the list of published clients could not be read`
    };
  }

  return input.published.includes(input.pinned)
    ? { kind: 'follow' }
    : {
        kind: 'forget',
        reason: `your saved room needs client ${input.pinned}, which is no longer published`
      };
};

/**
 * Runs `decideRoomPin`, reading the published list through `fetchPublished` only when the pin differs from the URL's
 * client (an equal pin needs no list).
 */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export const resolveRoomPin = async (
  input: { readonly current: string | undefined; readonly pinned: string },
  fetchPublished: () => Promise<readonly string[] | undefined>
): Promise<RoomPinDecision> =>
  input.current === undefined || input.current === input.pinned
    ? { kind: 'stay' }
    : decideRoomPin({ ...input, published: await fetchPublished() });
