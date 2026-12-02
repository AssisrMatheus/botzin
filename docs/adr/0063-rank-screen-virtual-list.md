# ADR 0063: The Rank screen: TanStack Virtual core and a ranking page around the player

> **Status:** Proposed, 2026-12-02 (owner request: Rank replaces Help)

## Context

The owner asked for the old Help screen to become a Rank screen: the player's own badge and the next badge on the left,
everyone ranked in a full-height list on the right, opening centred on the player, with pages loading above and below
from the real account service ([ADR 0062](0062-ranked-points-and-progression.md)). The ranking is unbounded (the service
accepts offsets to 1,000,000), so the list must virtualize, and the service answered only pages from an offset the
client had to guess.

## Decision

- **List.** `@tanstack/virtual-core` (the framework-agnostic engine under every TanStack Virtual adapter) in
  `packages/ui` (`RankBoard`). The component builds the `Virtualizer` while it renders, with the centred window as its
  first answer, so the server's markup and the client's first paint hold the same rows. It writes `scrollTop` itself and
  keeps its own Solid 2 signals for the visible slice. A row exists for every ranked player (a skeleton until its page
  arrives), so loading never moves the scrollbar.
- **Service.** `GET /api/account/ranking?around=me` answers the 50-row page that holds the signed-in account (pages
  start at multiples of 50, so the lazily loaded neighbours line up) with a `viewer` block: the zero-based `index`, the
  shared `position`, the points, the patente and the next patente with the points where it starts
  (`botzin_progression::next_patent`). The index counts the accounts before the viewer in the full ranking order, so it
  is exact inside a tie.
- **Client.** The container requests the pages the visible rows (plus 8 rows of overscan) still need once the scroll
  rests for 120 ms, nearest the middle first, never a page already loaded or on its way; a failed page waits 3 s.

## Alternatives

- `@tanstack/solid-virtual` 3.13.58 was installed first and rejected: it imports `createComputed` and `mergeProps` from
  `solid-js` and `reconcile` from `solid-js/store`, which Solid 2.0.3 removed or changed, and declares `solid-js ^1.3`.
  ADR 0058 hit the same wall with the TanStack Hotkeys adapter and made the same choice (core plus an own binding).
- A hand-written windowing loop would duplicate range, overscan and scroll-offset handling that the engine already
  tests.
- Asking the client to find the player (`ranking?offset=` by `rank` from `progression`) was rejected: `rank` is a shared
  position, not a row, so a tie spanning pages would leave the player off the first page.

## Consequences

The app owns a small Solid 2 binding (about 60 lines in `RankBoard.tsx`). Upgrading to an official Solid 2 adapter, if
TanStack ships one, replaces that binding and nothing else. The virtualizer's `scrollToIndex` is not used: 3.19 runs it
through a frame-based scroll state, and the board needs the first centring in the same pass as its data.
