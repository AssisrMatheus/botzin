# T-511: Account integration in the game (first screen, profile sync, directory forward)

- **Goal:** G5
- **Agent:** re-architect (main loop)
- **Oracle:** `bun test src/account` and the classic-menu DOM tests in `apps/game` pass; `cargo test -p
  botzin-classic-menu` passes; on the real GPU the dev server opens `/br/` and `/en/` on the login screen with
  OFFLINE and no account service, GUEST reaches the main menu with the guest icon, the nickname editor's LOG IN
  reopens the login screen, and a reload in the same tab stays on the menu
- **Attempts:** 0/3
- **Depends on:** T-508, T-509, T-510 (parent T-507)

## Objective

Open the game on the login screen, keep the profile in step with the account, and route `/api/account/*` to the
account worker when it is deployed.

## Done when

- [x] `MenuScreen::Login` (8), `OpenLogin` (39) and `ContinueAsGuest` (40) in the Rust menu, with a test
- [x] Boot: after the profile lease, a logged-in browser sends unsent changes, then takes the account's fields
- [x] The login screen opens first unless logged in, arriving through a room link, returning from a match or
      already a guest in this tab
- [x] Logged in, every profile write (any field but `room` and `avatar.recovery`) is sent as a PATCH
- [x] Top bar guest icon; nickname editor LOG IN (guest, out of a room) and LOG OUT (member)
- [x] `apps/classic-directory` forwards `/api/account/*` to an optional `ACCOUNTS` service binding, 404 without it;
      the dev server proxies it to `wrangler dev` on 8789

## Notes / evidence

Frames: `work/accounts/frames/` (main tree).

## Questions

## Attempt log

### Attempt 1 (2026-11-28, main loop, Claude Opus 5.5)

- Rust menu: `MenuScreen::Login` (8), `OpenLogin` (39), `ContinueAsGuest` (40); `cargo test -p botzin-classic-menu`
  21 passed (new `login_screen_opens_and_returns_as_guest`).
- `apps/game/src/account/`: client (`account-api.ts`), core loader, session, boot sync and write following
  (`profile-sync.ts`); `player-profile.ts`/`profile-storage.ts` report every durable write. `bun test
  src/account/profile-sync.test.ts` 7 passed; classic-menu DOM tests 70 passed (new `login-screen.dom.test.tsx`).
- `apps/classic-directory`: optional `ACCOUNTS` forward; `worker.test.ts` 9 passed.
- Real GPU (RTX 3070, agent-browser), dev server on 4331 with and without `wrangler dev` on 8789: `/br/` and `/en/`
  open on the login screen with OFFLINE when the service is down; GUEST reaches the menu with the guest icon; LOG IN
  in the nickname editor reopens the screen; reload in the tab stays on the menu; with the service: login as
  `Ze_Botz` replaced the profile and reloaded on the menu without the guest icon, a rename reached the account by
  PATCH (revision 4), LOG OUT brought the guest icon back and `GET session` answered 401. Frames:
  `work/accounts/frames/` (main tree).
- Fixes found while testing: the Login dispatch moved before the first snapshot (a signal write during render
  halted Solid); the GUI renderer skips the Login screen's empty file name.

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/account` 7+2, `@botzin/accounts` 7 and lint, `@botzin/ui` 457,
`botzin-classic-menu` 21, `apps/game` `src/account` 7 and classic-menu DOM 70, classic-directory `worker.test.ts` 9,
doc-links 0 broken; frames in `work/accounts/frames/` viewed. Report: `work/accounts/validation.md` (main tree).
Findings fixed after the pass: offline logout no longer drops the local session; `botzin.player-settings.v1` and
`botzin.lobby.profile.v1` moved into the profile namespace. Left as notes: the per-username throttle is
read-then-write (parallel attempts can pass 5 before the lock; the optional per-IP limiter narrows it), and
concurrent PATCHes may share a revision number (last write wins).
