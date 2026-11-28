# T-509: Account worker (Rust on Cloudflare Workers, D1)

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/accounts test` passes: native `cargo test` of the service against the rusqlite
  adapter, covering every route rule below; `pnpm --filter @botzin/accounts build` produces the worker bundle
- **Attempts:** 1/3
- **Depends on:** T-508

## Objective

`apps/accounts`: an optional account service on the Cloudflare free plan. Rust (workers-rs), D1 (SQLite) through a
swappable SQL adapter (INV-DATA-002), sessions after Lucia's scheme, no password ever stored.

## Done when

- [x] Service logic in a native-testable lib behind an async store trait; queries written once with sea-query; two
      adapters: D1 (wasm32 only) and rusqlite (native, tests and local runs). Swapping the database = new adapter +
      seed, nothing else (INV-DATA-002)
- [x] Migrations: numbered SQL files in `apps/accounts/migrations/` applied by `wrangler d1 migrations apply` and by
      the rusqlite adapter in tests
- [x] Credentials: the client sends `key` (base64url, 32 bytes, from T-508); the server stores
      `HMAC-SHA256(pepper, user_salt || key)` with a random 16-byte `user_salt`; constant-time compare. Pepper from the
      secret `ACCOUNT_PEPPER`; a fixed development pepper only when `ENVIRONMENT=development`
- [x] Sessions (Lucia `auth_session.ts`): token `id.secret`, id 80-bit base32 lowercase, secret 32 random bytes; store
      SHA-256(secret); constant-time compare; 30-day inactivity expiry, activity refresh at most hourly. Cookie
      `botzin_session`, HttpOnly, Secure, SameSite=Lax, Path=/api/account, Max-Age 30 days only when `remember`
- [x] CSRF: non-GET requests need `Origin` equal to the request origin (or `Sec-Fetch-Site: same-origin`)
- [x] Throttle: per canonical username, 5 failed logins then 60 s wait (stored in D1); optional Rate Limiting
      binding `LOGIN_LIMITER` per IP when bound; generic error for wrong username or password
- [x] Routes under `/api/account/`: `GET health`, `GET session`, `POST register`, `POST login`, `POST logout`,
      `GET profile`, `PATCH profile` as in `docs/specs/networking/accounts.md`
- [x] `wrangler.jsonc` with the D1 binding and worker-build; `.env.example`/README lines for the secret

## Notes / evidence

Research: `work/accounts/research.md` (main tree) sections 1-6. Free plan: 10 ms CPU, D1 100k row writes per day.

## Questions

- Lost passwords cannot be recovered (no e-mail). Owner question, 2026-11-28.

## Attempt log

### Attempt 1 (2026-11-28, re-analyst)

- Created `apps/accounts` (`botzin-accounts`, `@botzin/accounts`) listed in root `Cargo.toml` `members` only (comment
  explaining `worker-build` wasm32 + native rusqlite split): `queries.rs` (`sea-query` 1.0.2), `store.rs`
  (`SqlExecutor` trait + `SqlAccountStore`), `adapter_rusqlite.rs` (`rusqlite` 0.41 bundled, `cfg(not(wasm32))`),
  `adapter_d1.rs` + `worker_entry.rs` (`worker` 0.9.0 `d1`, `cfg(wasm32)`), `crypto.rs`, `session.rs`, `service.rs`,
  `migrations/0001_init.sql`, `wrangler.jsonc`, `.env.example`, `README.md`, and cross-platform `scripts/build.ts`.
- Updated `docs/specs/networking/accounts.md` Status to `Built`.
- Oracle checks:
  - `pnpm --filter @botzin/accounts test`: 7 native tests passed against `rusqlite` + `migrations/0001_init.sql`
    (schema `PRAGMA table_info`, RFC 4231 HMAC-SHA256, pepper rules, health/CSRF, register/409/session/logout,
    profile GET/PATCH/device-only rejection, 5-fail 60 s throttle, hourly refresh, 30-day expiry).
  - `pnpm --filter @botzin/accounts build`: installed `worker-build 0.9.0` and emitted
    `apps/accounts/build/worker/{shim.mjs,index.js (24.6K),index_bg.wasm (751.0K)}`.
  - `pnpm --filter @botzin/accounts typecheck`, `cargo clippy` (native + wasm32), `cargo fmt --all --check`,
    `cargo machete`, `rust-gate licences`, and `doc-links check`: all clean.
  - Note on `cargo deny`: `worker 0.9.0` unconditionally depends on `chrono 0.4.45` (`RUSTSEC-2026-0543`,
    unmaintained); `deny.toml` is outside this task's allowed write set and needs an ignore entry for
    `RUSTSEC-2026-0543` before `pnpm --filter @botzin/accounts lint` passes `cargo deny`.

### Review fixes (2026-11-28, main loop, Claude Opus 5.5)

- The hourly activity refresh re-sent the cookie without Max-Age, turning remembered sessions into tab-only cookies.
  The cookie is now set once (remembered: Max-Age 400 days) and the server's 30-day inactivity expiry ends the
  session; the session test checks no Set-Cookie on refresh and that the refresh extends the session.
- Every request hung under `wrangler dev`: `worker` 0.9 calls `tracing.getActiveSpan`, missing from wrangler 4.113's
  workerd. `apps/accounts` now pins wrangler 4.169 and compatibility date 2026-11-01; GET bodies are no longer read;
  `console_error_panic_hook` logs panics. `deny.toml` ignores RUSTSEC-2026-0543 (chrono through `worker`).
- Local check: register (201, Max-Age=34560000), GET/PATCH profile (revision 1 to 2, device-only `room` refused with
  `invalid_fields`), login without remember (no Max-Age), cross-origin POST refused (403).

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/account` 7+2, `@botzin/accounts` 7 and lint, `@botzin/ui` 457,
`botzin-classic-menu` 21, `apps/game` `src/account` 7 and classic-menu DOM 70, classic-directory `worker.test.ts` 9,
doc-links 0 broken; frames in `work/accounts/frames/` viewed. Report: `work/accounts/validation.md` (main tree).
Findings fixed after the pass: offline logout no longer drops the local session; `botzin.player-settings.v1` and
`botzin.lobby.profile.v1` moved into the profile namespace. Left as notes: the per-username throttle is
read-then-write (parallel attempts can pass 5 before the lock; the optional per-IP limiter narrows it), and
concurrent PATCHes may share a revision number (last write wins).
