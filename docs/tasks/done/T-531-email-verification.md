# T-531: E-mail verification at registration

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/accounts test`, `pnpm --filter @botzin/email-templates test`,
  `pnpm --filter @botzin/ui test src/menu/LoginScreen.test.tsx` and in `apps/game` the
  pinned Bun on `src/account` and `src/shell/classic-menu` (the workspace script ignores a path and runs the whole
  suite) all pass, with the tests listed under "Done when" present ([`../../architecture/validation.md`](../../architecture/validation.md))
- **Attempts:** 1/3
- **Depends on:** T-513

## Objective

A new account needs an e-mail address and cannot log in until its owner opens the verification link, which also logs
them in (owner, 2026-12-01).

## Done when

The contract is [`accounts.md`, "E-mail verification"](../../specs/networking/accounts.md#e-mail-verification).

Server (`apps/accounts`, `packages/email-templates`):

- [x] Migration `0004` adds `accounts.email_verified_at` (earlier accounts verified) and `email_verifications`.
- [x] A test pins each rule: `register` without or with a bad e-mail answers 400 `invalid_email`; `register` answers
      202 with no cookie and sends one message whose link carries the token; 503 `email_unavailable` creates no
      account; `login` before verifying answers 403 `email_unverified` with no cookie and re-sends at most once in 5
      minutes; `verify` answers 200 with the cookie, the fields and the registration's `remember`, and then `login`
      works; a spent, unknown or expired token answers 410 `verify_expired`; a taken name whose unverified account's
      link expired can be registered again; an account from before the migration logs in; a completed password reset
      verifies the account.
- [x] The `verify-email` template renders in `en` and `br` with only its placeholders left.
- [x] **Token forgery (owner, 2026-12-01).** The token is 32 bytes from the worker's CSPRNG and nothing else: not
      derived from the username, the address, the time or a key. Only its SHA-256 is stored, and the lookup is by
      that hash. `verify` rejects a token that is not 43 base64url characters before touching the store. The token is
      spent in the same statement that reads it (one `DELETE ... RETURNING`, or an equivalent single write), so two
      requests with one token give one session. A token for one account never verifies another, and a password-reset
      token never passes `verify` nor a verification token `reset`. Tests pin: a malformed token, a token one
      character off, a reset token sent to `verify`, a replayed token and an expired one all answer 410.
- [x] **CRLF and injection (owner, 2026-12-01).** An `email` holding CR, LF, any other control character, a space, a
      comma, `<`, `>`, `"` or a second `@` answers 400 `invalid_email` (tests pin `a@b.co\r\nBcc: x@y.z` and its
      `%0d%0a` form taken literally). `locale` is `en` or `br` and anything else becomes `en`; it is never copied
      into the link. The username, the address and the token reach the link, the subject, the HTML and the log only
      through values the worker validated or escaped; the `log` adapter writes no raw CR or LF. No request value
      reaches a response header. The link's `<site>` comes from `ACCOUNT_SITE_URL`; when the worker falls back to
      the request's origin, that origin must have passed the same-origin check, and the worker reports how the
      existing reset link handles a forged `Origin` or `Host`.

Client (`apps/game`, `packages/ui`, `packages/i18n`, `apps/storybook`):

- [x] The registration form requires a valid e-mail; a test pins that it does not submit without one.
- [x] After `register` the player stays signed out and sees the "check your e-mail" notice; a test pins it.
- [x] A page opened with `#verify=<token>` calls `verify`, then does what a login does; an expired link opens the
      login screen with its message; tests pin both.
- [x] `email_unverified` at login shows its message. Every new string exists in `en` and `pt-BR`.

## Notes / evidence

- Owner request, 2026-12-01: "When users create a new account, they must put an email. Now they must verify before
  log in. The verify link also logs in right after".
- Orchestrator decisions (not owner-stated, listed in the handoff for review): earlier accounts count as verified;
  the link lasts 24 hours; a login with the right password re-sends the link; an expired unverified account frees
  its name; a completed password reset verifies; `PUT email` is unchanged.

## Questions

## Attempt log

Append one entry per attempt ([`../../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

### Client

- **Attempt 1 (re-analyst).** `register` sends `email` and `locale`, expects 202, starts no session; `login` sends
  `locale` and maps 403 `email_unverified`; new `verify(token)` shares the login path (`signedIn`). The page reads
  `#verify=`/`#reset=` only when exactly 43 base64url characters (`account/link-token.ts`), and drops the fragment at
  boot before any call; `LoginContainer` verifies at mount, an expired link shows `account_verify_expired`. The
  register e-mail is `required`, after register the screen returns to login with `account_verify_sent`.
  The shared Rust e-mail rule (`packages/account/src/credentials.rs`) now also rejects control characters, `,<>"`;
  `packages/account/dist` WASM rebuilt (git-ignored). Checks pass: ui `LoginScreen.test.tsx` (10), game
  `src/account` (13) and `login-screen.dom.test.tsx` (5), storybook test (455), `@botzin/account` test and lint,
  game and ui typecheck, ui lint. `@botzin/game` lint shows one error in untouched
  `scenes/match/net/ranked/ranked-match.ts` (export order, pre-existing). The worktree lacked git-ignored build
  outputs (`packages/*/dist`, `apps/storybook/__generated__`), copied from the main checkout to run the suites.
  No e2e harness registers an account (grep of `apps/game/e2e` found none).

### Server

Attempt 1 (re-analyst, 2026-12-01). Oracle: `pnpm --filter @botzin/accounts test` 43 pass; `pnpm --filter @botzin/email-templates test` 6 pass;
both packages' `lint` and `typecheck` clean.

- Migration `0004_email_verification.sql`, `email_verifications` queries and store methods, `register`/`login`/`verify`, and a reset that verifies,
  in `apps/accounts/src/{queries,store,service}.rs`; `verify-email` template (`packages/email-templates`, generated beside the reset files).
- One test per rule in `src/service/tests/email_verification.rs`, plus the template tests and `renders_verify_templates_with_html_escaping`.
  Older tests that registered and expected a session use the helper `register_verified` (registers, marks verified, logs in).
- Token: 32 CSPRNG bytes, SHA-256 stored, `verify` refuses anything but 43 characters before the store, and `DELETE ... RETURNING` reads and spends it.
- `register` and `login` take `locale` from the body in `apps/accounts` (`LocaleField`), because `packages/account`'s `RegisterRequest`/`LoginRequest`
  have no such field and that package belongs to the client worker. `en` unless `pt-BR`/`br`; the link uses the fixed segment, never the value.
- **Finding, fixed:** the reset link's `<site>` fell back to the request origin, which a forged `Host` with a matching `Origin` passes through the
  same-origin check. Now the fallback applies only to loopback origins (`link_site`); otherwise `forgot` and `register` answer 503 `email_unavailable`.
  The existing reset test relied on the fallback and now sets `ACCOUNT_SITE_URL`. The `log` adapter replaces control characters.
- Not in scope, for the client worker: `RegisterResponse` in `packages/account` is no longer what `register` answers (202 `{username}`).

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - FAIL

- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 9308 citations in 2021 files, 587 Covers entries, 0 broken`. New code cites `accounts.md#e-mail-verification`.
- **Oracle.** Re-run on this tree: `@botzin/accounts test` 43 pass; `@botzin/email-templates test` 6 pass; `@botzin/account test` 2 pass plus `cargo test -p botzin-account` 9 pass; `@botzin/ui test src/menu/LoginScreen.test.tsx` 10 pass; game `bun test src/account src/shell/classic-menu` 31 pass and the dom config on the same paths 90 pass, 0 fail. The task's `pnpm --filter @botzin/game test src/account src/shell/classic-menu` ignores its paths (the script runs all of `src`) and exits 1 on two unrelated tests (world_1 TSL materials, swamp detailTexture); the oracle line should name the narrow commands.
- **Frames.** None (no visual oracle).
- **Diff.** Token: 32 CSPRNG bytes, SHA-256 stored, 43-char check before the store, `DELETE ... RETURNING` through `query_all` in both adapters (`adapter_d1.rs:126` `.all()`, rusqlite), separate tables keep reset and verify tokens apart, expiry in SQL (`expires_at > ?`). Login answers 403 only after the key passes (`service.rs:645`). Sessions come only from `issue_login_response` (login after the verified check, verify). E-mail rule is the shared `validate_email` (`credentials.rs:165`), called by the server; HTML escaped; log adapter strips control characters; locale maps to a fixed segment. `is_loopback_origin` is fed only `url.origin().ascii_serialization()` (`worker_entry.rs:69`), so `localhost.evil.com`/`127.0.0.1.evil.com` fail; production sets `ACCOUNT_SITE_URL`. Migration 0004 is forward-only, STRICT, back-fills `email_verified_at = created_at`. Client: fragment shape-checked (`link-token.ts`) and dropped by `replaceState` before any call; a failed verify leaves storage alone.
- **Verdict.** FAIL.
  1. Verify vs re-register race: `handle_verify` (`service.rs:539-548`) spends the token, then reads the account, then marks it verified in separate statements. Between the claim and `mark_email_verified`, the account is unverified with no live row, so a concurrent `register` for the same name passes `delete_expired_unverified_account` (`queries.rs` NOT EXISTS live row) and deletes the account that is being verified, taking its username; the owner's click then answers 410 or 500. Fix: mark verified and spend in one atomic batch (e.g. `UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = (SELECT account_id FROM email_verifications WHERE token_hash = ? AND expires_at > ?)` then the `DELETE ... RETURNING`, in one `execute_batch`/transaction), and a test that runs `register` between claim and mark.
  2. Hygiene: `packages/account/src/wire.rs:28-57` still declares `RegisterRequest.email` as optional "for password reset only", no `locale`, and `RegisterResponse` as `201 { username, revision }`. Make `email: String` (required), add `#[serde(default)] locale: String` to `RegisterRequest` and `LoginRequest`, replace `RegisterResponse` with the 202 `{ username }` shape, and drop `LocaleField`/`RegisterAccepted` from `apps/accounts/src/service.rs:64-85`.
  - Not blocking: no per-address mail throttle (each new username, or a login every 5 minutes with a known key, mails any address; Turnstile is the only brake). `ranked-match.ts:54` `perfectionist/sort-named-exports` also fails on main (`47db01df`): pre-existing, untouched here.

### Fix after the first validation (2026-12-01, main loop)

`verify` now marks the account verified by the token's hash (`mark_email_verified_by_token`, one UPDATE on the live
link) before the `DELETE ... RETURNING` spends the link, so an account is never unverified without a live link and a
registration between the two statements gets 409. Test:
`a_registration_between_verifying_and_spending_cannot_take_the_name`. `RegisterResponse` in
`packages/account/src/wire.rs` is the 202 shape and the local `RegisterAccepted` is gone; `locale` is still read by
the local `LocaleField`. `pnpm --filter @botzin/accounts test`: 44 pass; accounts and account lint clean.

### Validation (second pass) (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

Scope: the verify vs re-register race from the first validation, and `RegisterResponse`.

- **Citations.** Not re-run (no new citations beyond `accounts.md#e-mail-verification` on the changed items).
- **Oracle.** `pnpm --filter @botzin/accounts test` on this tree: `test result: ok. 44 passed; 0 failed`, including
  `a_registration_between_verifying_and_spending_cannot_take_the_name`; `pnpm --filter @botzin/accounts lint` exit 0.
- **Frames.** None.
- **Diff.** `claim_verification` (`service.rs:546-566`) runs U = `mark_email_verified_by_token` (`queries.rs:346`,
  `UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = (SELECT account_id FROM
email_verifications WHERE token_hash = ? AND expires_at > ?)`), then D = `claim_email_verification`
  (`DELETE ... RETURNING`), both with the same `now`. Register's delete (`queries.rs:363`) needs `email_verified_at IS
NULL` and no live link. (1) Interleavings: before U the link is live, so register cannot delete; after U the account
  is verified, so it never can. Login-resend or a second verify between U and D leaves the account verified and makes
  D return nothing (410); expiry between them cannot happen (one `now`). A register whose clock already sees the link
  expired, before U, deletes the account and (`ON DELETE CASCADE`, migration 0004) its link: U and D both match nothing,
  410, which is expiry, not the race. D cannot succeed when U matched nothing: same predicate, and a replacement link
  has a new hash. (2) U only touches the account named by a live row whose `token_hash` (UNIQUE) is the presented one;
  expired, replaced, unknown tokens match nothing; a token can only verify its own account. Verified-but-410 happens
  only after a token holder ran U, and grants nothing: the session still needs D's row or a login with the key.
  (3) Sessions come only from D's returned row, a single `DELETE ... RETURNING`: one session per token. (4) Plain
  SQLite (scalar subquery in `WHERE`); sea_query emits SET values before WHERE values; the test's 409 after U alone
  proves binding on rusqlite; D1 binds `Value::Bytes` as `Uint8Array` (`adapter_d1.rs:71`) like the other blob queries.
  `wire.rs` `RegisterResponse` is now `{ username }` with the 202 doc and is what `handle_register` returns
  (`service.rs:404-410`).
- **Verdict.** PASS. Not blocking: `LocaleField` (`service.rs:83`) still reads `locale` beside `RegisterRequest` and
  `LoginRequest`, which have no `locale` field; `RegisterRequest.email` stays `Option` (documented why).
