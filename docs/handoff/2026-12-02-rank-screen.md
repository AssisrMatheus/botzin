# Rank screen, 2026-12-02

> **Status:** Built

The top bar's Help button is now **Rank**. Its screen keeps the old Help background and Back button and shows the
ranking: the player's badge, position, points and next badge on the left; everyone ranked on the right in a virtualized
list that opens centred on the player and loads pages above and below ([spec](../specs/ui/classic-menu.md#rank),
[ADR 0063](../adr/0063-rank-screen-virtual-list.md)). Hovering or focusing a row shows its room player card (name and
badge only) in a reserved slot.

- Backend: `GET /api/account/ranking?around=me` (`apps/accounts`), with an exact row index and the next patente
  (`botzin_progression::next_patent`); `ranking_around_me_pages_to_the_viewer` and `next_patent_is_the_next_floor` test it.
- UI: `RankBoard` in `packages/ui/src/menu/rank/` (story `Blocks/RankBoard`), `RankContainer` in the game shell,
  `RoomRosterPlayer.bare` for the name-and-badge card.
- Library: `@tanstack/solid-virtual` does not run on Solid 2.0.3, so the board uses `@tanstack/virtual-core` with its own
  binding; `scrollToIndex` is avoided on purpose (frame-based in 3.19).

**Not done.** No Storybook snapshot baseline was blessed (re-blessing needs the owner), and the screen was not looked at
in a real browser against the real Portuguese art: tests use placeholder art. The badge art is only 13 × 34, so the large
badge is a 4× pixel enlargement; the owner may want a hand-drawn one. The Help text list stays in the asset pack and
`MenuText.helplist`, unused.
