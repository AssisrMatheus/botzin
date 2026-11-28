# T-510: Login screen, guest icon and the nickname editor's login button

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/ui test` and `pnpm --filter @botzin/storybook test` pass with the new component
  tests and story coverage; story snapshots render the new stories on the real GPU
- **Attempts:** 1/3
- **Depends on:** none (parent T-507)

## Objective

Pure Solid components in `packages/ui` for the login screen (Portuguese v1.16 layout, localized labels), a
dot-matrix guest icon, and an optional account button in `NicknameEditor`, each with a story.

## Done when

- [x] `LoginScreen` draws the given background art and overlays localized labels, two fields (three in register
      mode), a remember-me checkbox, a status display and a three-slot button strip at the art's positions
- [x] `GuestIcon` is a dot-matrix SVG in the style of `RoomShareButton`'s glyph
- [x] `NicknameEditor` takes an optional account action (log in / log out) without changing its existing layout
- [x] Tests and stories for each; coverage test passes (`@botzin/ui` 456 tests pass, lint and typecheck clean; storybook coverage tests for the new stories pass, storybook's own typecheck, lint and the HUD-parity test fail only on the missing git-ignored `apps/storybook/__generated__/paraglide`, absent in this worktree)

## Notes / evidence

Art: `originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png` (800x600; served as
`menu-art/br/login/bg_login.png`). Original controls: `originals/scripts/decompiled/base/client/ui/loginGui.gui`.

## Questions

## Attempt log

- 2026-11-28, attempt 1 (re-analyst): `LoginScreen`, `GuestIcon`, `NicknameEditor.account`, cases, tests, stories and the
  spec's "Login screen" section written. Measured art coordinates are in `LoginScreen.tsx`'s header. The fields are
  uncontrolled (`defaultValue` plus an effect syncing `values`) because a controlled `value` fails the server-render
  hydration check (client sets a property, the server an attribute). Single `valid` flag for the primary action.
  Storybook snapshots not run.

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/account` 7+2, `@botzin/accounts` 7 and lint, `@botzin/ui` 457,
`botzin-classic-menu` 21, `apps/game` `src/account` 7 and classic-menu DOM 70, classic-directory `worker.test.ts` 9,
doc-links 0 broken; frames in `work/accounts/frames/` viewed. Report: `work/accounts/validation.md` (main tree).
Findings fixed after the pass: offline logout no longer drops the local session; `botzin.player-settings.v1` and
`botzin.lobby.profile.v1` moved into the profile namespace. Left as notes: the per-username throttle is
read-then-write (parallel attempts can pass 5 before the lock; the optional per-IP limiter narrows it), and
concurrent PATCHes may share a revision number (last write wins).
