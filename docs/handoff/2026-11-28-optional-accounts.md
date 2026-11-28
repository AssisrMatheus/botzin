# Optional accounts and the login screen

T-507 opens the game on the original's login screen and adds optional accounts. Children: T-508 (account core),
T-509 (account worker), T-510 (login UI), T-511 (game integration). Contract: [accounts](../specs/networking/accounts.md),
[ADR 0060](../adr/0060-optional-accounts.md).

- **Screen.** The Portuguese v1.16 `bg_login.png` in both languages, with localized labels drawn over the baked ones
  (owner, 2026-11-28). Buttons: NEW ACCOUNT / LOGIN / GUEST, or BACK / CREATE / GUEST while registering. SAIR/EXIT and
  the close box are left out. The big display reads OFFLINE when the account service does not answer.
- **When it shows.** First screen for a guest who did not come through a room link, is not returning from a match
  and has not chosen GUEST in this tab. A live session skips it.
- **Guests.** The top bar marks a guest with a dot-matrix icon beside the nickname. The nickname editor offers
  LOG IN (outside a room) and, once logged in, LOG OUT.
- **Profile.** The account owns every `botzin.player.v1.<id>.*` field except `room` and `avatar.recovery`, including
  fields added later. Logging in replaces the local profile and reloads. A logged-in boot pulls the account before
  anything reads the profile (2.5 s limit, then the local copy). Every later write goes up as a PATCH.
- **Server.** Rust worker `apps/accounts` (workers-rs 0.9, D1, sea-query, rusqlite for tests). The browser derives an
  Argon2id key in WASM, so the password never leaves it. The worker stores HMAC-SHA256(pepper, salt ‖ key). Sessions
  follow Lucia's scheme in an HttpOnly cookie.

## Not deployed yet (owner)

Production has no account worker, so the directory worker answers `/api/account/*` with 404 and the screen reads
OFFLINE. To turn accounts on:

1. `pnpm --filter @botzin/accounts exec wrangler d1 create botzin-accounts`, then put the id in
   `apps/accounts/wrangler.jsonc` (`database_id`).
2. `wrangler d1 migrations apply botzin-accounts --remote` and `wrangler secret put ACCOUNT_PEPPER` (32+ random
   bytes) from `apps/accounts`.
3. `pnpm --filter @botzin/accounts exec wrangler deploy`.
4. Add `"services": [{ "binding": "ACCOUNTS", "service": "botzin-accounts" }]` to
   `apps/classic-directory/wrangler.jsonc`. Optionally, uncomment the `LOGIN_LIMITER` rate limit.
5. Optionally, add an accounts deploy step to `.github/workflows/cloudflare.yml`.

## Open questions

- No e-mail is stored, so a lost password cannot be recovered (T-509).
- The Portuguese art is v1.16 and its display has no news text. The English v1.17 "Loading News..." feed is not ported.

## Closing suites

Lint, format and typecheck pass on `cec49e24`. In `test`, one case fails that this batch did not touch:
`apps/game/src/scenes/match/sim/sim-wasm-frame-at.test.ts`, "a released sim without the cell export still frames
through frameAt". The older released sim in `work/` refuses today's setup document with code 4. It is tied to the
setup and attribute change in `e390fa89` (T-506); no sim code changed here. Records: `work/accounts/closing-*.out`.
Browser suites on the RTX 3070:

| Suite                     | Result                                           | Compared with earlier `main` records      |
| ------------------------- | ------------------------------------------------ | ----------------------------------------- |
| MVP                       | 7/7                                              | Same                                      |
| restart                   | 1/1                                              | Failed in the last two records            |
| planted restart (control) | FAIL, as it must                                 | Same                                      |
| presets                   | Pass                                             | Same                                      |
| Classic                   | 8/10: rows 1 and 10 fail                         | Both rows failed before this batch        |
| e2e                       | 36 FAIL lines                                    | All appear in the last two `main` records |
| waiting-camera            | FAIL: ui-sdk `meter` warning, no accessible name | Same as the previous record               |

## Next

1. Deploy as above, then run a two-device check: log in on two browsers, edit on one and reload the other.
2. Move key derivation to a Web Worker if the short main-thread pause during LOGIN shows on slow phones.
3. An e2e harness mode for the login screen and the account round trip against `wrangler dev`.
