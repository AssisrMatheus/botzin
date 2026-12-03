# Onboarding screen, 2026-12-02

T-549 adds one screen before the menu. A player whose local profile has not chosen yet picks a starting experience,
Classic or Modern: after LOGIN or GUEST, and also on a page that skips the login screen, such as a room link. The
choice writes the Video settings in one transaction and the profile field `onboarding` records it
([spec](../specs/ui/classic-menu.md#onboarding)).

- **Classic** is the Options screen's "Classic settings" write. **Modern** is every Video setting at `medium`, both
  lens switches on, geometry detail 2, sharpness 0.2, bloom 0.15, dynamic resolution off, motion blur 0, frame limiter
  off. Foot IK stays on in both.
- A profile with no saved graphics (a spectator, a room-link guest) plays with the Modern values without saving
  them; a `?debug` page keeps the Classic start, which the harnesses use.
- The page is the Credits page's frame with the top bar inert, the baked title covered and no Back button
  (`OnboardingScreen` in `packages/ui`, story `Blocks/OnboardingScreen`).
- The two thumbnails are frames of the port on the real GPU; the recipe is `work/onboarding/RECIPE.md`.

## Uncertain

- The thumbnails miss parts of the owner's brief, which the owner accepted for now: the bot stands on the platform at
  the bridge head, not mid-span; only the repair drone shows; the Green Land screen is blank in the Modern frame.
- The browser harnesses play as a player who already chose: `e2e/browser.ts` sets the device-wide key
  `botzin.onboarding.v1` before the first page of an origin (`onboarded: false` turns it off, as `offline-play` does).
  The menu harnesses without `?debug` (`classic-menu`, `classic-teams`, `offline-play`) now run their matches with the
  Modern values on a fresh profile; none of them was rerun in this session.
- `PadMenuContainer.dom.test.tsx` fails under the host's global Bun (`spyOn` on accessor properties); it is unrelated
  to this task.

## Host

`/` reached 100% during the session. Incremental compile-cache entries older than seven days were deleted from the
shared `target/debug/incremental` (12 GB). `target/` still holds about 475 GB and needs the owner's cleanup.

## Next

1. Recapture the thumbnails at mid-span with both drones visible, if the owner asks.
2. Run `classic-menu`, `classic-teams` and `offline-play` once on the new defaults.
3. Clean the shared cargo target directory.
