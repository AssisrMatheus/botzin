// The match's input as the page URL gives it (T-378): the query and the fragment, untouched. The match scene's
// `resolve` reads and checks every value (`scenes/match/url-params.ts`, `resolve.ts`); the shell only says where the
// input came from, so no match rule or default lives on this side.

/** The part of `location` a match is read from. */
export type MatchPage = {
  /** `location.hash`: the room's `#r=<room>&s=<secret>` fragment, or empty. It never leaves the page (INV-NET-003). */
  readonly hash: string;
  /** `location.search`. */
  readonly search: string;
};

/** The untrusted input of a URL match: the page's query and fragment under `url`, which marks the URL form. */
// spec: docs/specs/game/scenes/match.md#params
export const matchInputOf = ({ hash, search }: MatchPage) => ({
  url: { hash, search }
});
