# T-513: Account worker: e-mail, password reset, Turnstile, e-mail adapters

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/account test` and `pnpm --filter @botzin/accounts test` and `lint` pass, with
  native tests for every rule in the spec sections "Bot protection", "Password reset" and "E-mail adapters"
- **Attempts:** 1/3
- **Depends on:** T-509 (parent T-512)

## Objective

Implement the worker side of `docs/specs/networking/accounts.md` "Bot protection", "Password reset" and "E-mail
adapters" in Rust.

## Done when

- [x] `packages/account`: e-mail rule, wire types (register `email`/`turnstile`, login `turnstile`, forgot, reset,
      reset/check, PUT email), WASM export `validateEmail` with a bun test
- [x] Migration `0002_*.sql`: `accounts.email`, `password_resets`, per-account reset throttle
- [x] Turnstile verification behind a small trait (fetch on wasm32, fake in tests); skipped without the secret
- [x] `src/email/`: `adapter.rs` (port), `adapters/log.rs`, `adapters/disabled.rs`, `source.rs`, template filling
- [x] Routes and tests for forgot (202, 503, throttle, unknown user), reset/check, reset (sessions dropped, token
      single use, expiry), PUT email

## Notes / evidence

## Questions

## Attempt log

### Attempt 1 (2026-11-28, gemini-4-neon re-analyst)

- Implemented `validate_email`, `EmailError`, `MAX_EMAIL_LEN`, new wire types (`ForgotPasswordRequest`,
  `ResetCheckRequest`, `ResetCheckResponse`, `ResetPasswordRequest`, `UpdateEmailRequest`, plus `email`/`turnstile` on
  `RegisterRequest` and `turnstile` on `LoginRequest`), and WASM FFI export `botzin_account_validate_email` /
  `validateEmail` in `packages/account` (rebuilt `dist/botzin_account.wasm`).
- Added forward-only migration `apps/accounts/migrations/0002_password_reset.sql` (`accounts.email`, `password_resets`,
  `reset_throttles`), `sea-query` statements, and atomic store batches (`save_password_reset_and_throttle`,
  `complete_password_reset`, `update_account_email`).
- Added `apps/accounts/src/turnstile.rs` (`TurnstileVerifier`, `DisabledTurnstileVerifier`, wasm32
  `CloudflareTurnstileVerifier` using `worker::Fetch` to `siteverify` checking `action == "botzin-account"`),
  `apps/accounts/src/email/{adapter,source,template}.rs` and `adapters/{log,disabled}.rs` loading the generated
  templates with `include_str!` (none overwritten), wired `TURNSTILE_SECRET_KEY`/`EMAIL_ADAPTER`/`ACCOUNT_SITE_URL` in
  `worker_entry.rs`, and set `"workers_dev": false` in `apps/accounts/wrangler.jsonc`.
- Checks (all PASS): `pnpm --filter @botzin/account build`, `pnpm --filter @botzin/account test` (8 Rust + 2 Bun),
  `pnpm --filter @botzin/accounts test` (16 Rust), `pnpm --filter @botzin/account lint`, `pnpm --filter @botzin/accounts lint`
  (native + wasm32 clippy, machete, licences, cargo-deny), `typecheck` (both crates + rustdoc), `cargo fmt --all --check`,
  and `pnpm --filter @botzin/doc-links start check` (0 broken).

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/accounts` 17 and lint, `@botzin/account` 2, `@botzin/email-templates`
4, `LoginScreen.test.tsx` 10, `apps/game` `src/account` 7 and `login-screen.dom.test.tsx` 2; production health 200
and `email/x/logo.png` a 160x46 PNG; no PNG derived from the originals tracked. Report:
`work/accounts/validation-t512.md` (main tree). Left as notes: `forgot` answers after the database write and the send
(a timing difference reveals an account with an e-mail); two concurrent resets with one token race (only the token
holder can, last write wins); Turnstile does not check the hostname.
