# T-508: Account core crate (shared rules, client key derivation)

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/account test` passes (Rust unit tests + the wasm bridge test); `pnpm --filter
  @botzin/account build` emits `packages/account/dist/botzin_account.wasm`
- **Attempts:** 1/3
- **Depends on:** none (parent T-507)

## Objective

A Rust crate `packages/account` (`botzin-account`, `@botzin/account`) holding the rules both the browser and the
account worker use, built to WASM for the app like `packages/classic-menu`.

## Done when

- [x] Username rule: 3..=12 characters (the original `txtLoginNick` `maxLength = "12"`, `loginGui.gui`), ASCII letters,
      digits, `_` and `-`; uniqueness is case-insensitive (canonical form = lowercase)
- [x] Password rule: 8..=128 Unicode scalar values (port rule; the original's 12-character `txtLoginPass` limit is
      too short for a hashed password and is not kept)
- [x] Client key derivation: Argon2id, m = 19456 KiB, t = 2, p = 1, 32-byte output, salt = SHA-256 of
      `"botzin-account-v1:" + canonical username`; unit test pins one known vector
- [x] Profile field rules: field name `^[a-z0-9][a-z0-9._-]{0,63}$`; value at most 65536 bytes; at most 64 fields
      and 524288 bytes in total; device-only fields that never sync: `room`, `avatar.recovery`
- [x] Wire types (serde JSON) for the account API in `docs/specs/networking/accounts.md`
- [x] WASM exports for the shell: username/password validation, key derivation (base64url out), field sync rule;
      a TS bridge `src/account-wasm.ts` like `packages/classic-menu/src/classic-menu-wasm.ts` with a bun test

## Notes / evidence

Research: `work/accounts/research.md` (main tree), section 3: client-side Argon2id because Workers free allows 10 ms
CPU per request.

## Questions

## Attempt log

### Attempt 1 (2026-11-28, re-analyst)

- Created `packages/account` (`botzin-account`, `@botzin/account`) with `credentials.rs`, `profile.rs`, `wire.rs`,
  `ffi.rs`, `src/account-wasm.ts`, `src/index.ts`, and `src/account-wasm.test.ts`; added to root `Cargo.toml`
  `members` and `default-members`; recorded `docs/adr/0060-optional-accounts.md` (Proposed) in `docs/adr/index.md`.
- Pinned Argon2id (`m = 19456 KiB, t = 2, p = 1`, salt `SHA-256("botzin-account-v1:" + canonical)`) vector for
  `("player_1", "correct horse battery staple")` -> `He2hXTgaZtA9MyhF6H8CYN8KouTaNWBhKM0erIIXaM0` in both Rust and Bun
  WASM bridge tests.
- Oracle checks:
  - `pnpm --filter @botzin/account build`: emitted `packages/account/dist/botzin_account.wasm` (66,906 bytes).
  - `pnpm --filter @botzin/account test`: 7 Rust unit tests passed, wasm32 test target built/ran, 2 Bun bridge tests
    (20 assertions) passed.
  - `pnpm --filter @botzin/account lint` & `typecheck`: clean (`cargo machete`, `licences`, `cargo deny`, clippy
    native + wasm32, `bun lint`, `cargo check` native + wasm32, `cargo doc`, `tsc --noEmit`).
  - `pnpm --filter @botzin/doc-links start check`: PASS (0 broken).

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/account` 7+2, `@botzin/accounts` 7 and lint, `@botzin/ui` 457,
`botzin-classic-menu` 21, `apps/game` `src/account` 7 and classic-menu DOM 70, classic-directory `worker.test.ts` 9,
doc-links 0 broken; frames in `work/accounts/frames/` viewed. Report: `work/accounts/validation.md` (main tree).
Findings fixed after the pass: offline logout no longer drops the local session; `botzin.player-settings.v1` and
`botzin.lobby.profile.v1` moved into the profile namespace. Left as notes: the per-username throttle is
read-then-write (parallel attempts can pass 5 before the lock; the optional per-IP limiter narrows it), and
concurrent PATCHes may share a revision number (last write wins).
