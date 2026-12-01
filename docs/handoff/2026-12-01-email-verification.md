# E-mail verification at registration (T-531)

Owner request, 2026-12-01: a new account must give an e-mail address and verify it before logging in; the link also
logs in; take care with token forgery and CRLF. Contract:
[`accounts.md`, "E-mail verification"](../specs/networking/accounts.md#e-mail-verification).

## What landed

- `apps/accounts`: migration `0004_email_verification.sql`, `register` (202, no session), `login` (403
  `email_unverified`, re-send at most every 5 minutes), `POST verify` (verifies, then answers as a login), a
  completed reset verifies, the `verify-email` message in `en` and `br`.
- Token: 32 random bytes, stored as SHA-256, 43 characters checked before the store, verified then spent by one
  `DELETE ... RETURNING`. E-mail addresses with control characters, commas, `<`, `>` or `"` are refused by the
  shared rule in `packages/account`; the log adapter strips control characters.
- Mailed links (reset included) take `<site>` from `ACCOUNT_SITE_URL`; without it only a loopback origin serves.
  Before, a forged `Host` with a matching `Origin` could put another site in a reset link.
- Client: required e-mail at registration, the "check your e-mail" notice, `#verify=<token>` at boot, the
  unverified and expired-link messages, `en` and `pt-BR`.
- Validation: first pass FAIL on a verify versus re-register race, fixed in the main loop with a test; the second
  pass result is in the task's Attempt log.

## Not done, not checked

- No browser run and no real e-mail was sent: everything is unit and service tests.
- Nothing limits mails per address beyond Turnstile and the 5 minute re-send; a new username per request can mail
  any address.
- `PUT email` still changes or clears the address without verifying it.
- `pnpm --filter @botzin/game lint` fails on `apps/game/src/scenes/match/net/ranked/ranked-match.ts:54` (export
  order), on main too; two unrelated game tests (world_1 materials, swamp `detailTexture`) fail in the full suite.

## Owner questions

- Orchestrator choices to confirm: earlier accounts count as verified; 24 hour link; a login with the right key
  re-sends; an expired unverified account frees its name; a reset verifies.
- The spec says the Workers Free plan delivers only to the Cloudflare account's verified destination addresses. If
  that still holds in production, new players cannot receive the link and so cannot register.

## Next

1. Send one real verification mail in production and open the link.
2. Decide on a per-address mail limit and on verifying a changed address.
3. Fix the `ranked-match.ts` export-order lint error.
