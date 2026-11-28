# 0060. Optional accounts on Cloudflare Workers and D1

- **Status:** Accepted (owner request 2026-11-28: Cloudflare free plan, Rust first, no Postgres; T-507..T-511)
- **Date:** 2026-11-28

## Context

Players want to keep one profile (avatar loadout, settings, progression) across browsers while preserving
`INV-PLATFORM-004` (playing never requires a server we operate; guest play works offline or when the account service is
down) and `INV-DATA-002` (persistent storage goes through a swappable SQL adapter, starting with SQLite).

The service targets Cloudflare's free plan (`work/accounts/research.md`, 2026-11-28):

- Worker CPU per HTTP request: **10 ms** (Error 1102 on sustained overruns).
- D1 free tier: 500 MB per database, 5 M rows read/day, 100,000 rows written/day, 50 queries per Worker invocation
  (`db.batch()` counts as 1), 100 bound parameters per query.
- Workers KV free tier: 1,000 writes/day.
- Durable Objects (SQLite backend): 100,000 requests/day, 100,000 rows written/day.
- WebCrypto PBKDF2 in `workerd` rejects more than 100,000 iterations (`cloudflare/workerd#1346`), below OWASP's 600,000
  recommendation, and server-side Argon2id in WASM (`m = 19456 KiB, t = 2, p = 1`) exceeds the 10 ms free-plan CPU
  budget.

## Decision

1. **Storage: Cloudflare D1 (SQLite) behind a swappable SQL adapter (`INV-DATA-002`).** All queries live once in a
   native-testable Rust library behind an async `SqlExecutor` trait. Production runs against D1 (`wasm32`); tests and
   local verification run against bundled `rusqlite` using the same forward-only SQL migrations in
   `apps/accounts/migrations/`.
2. **Query builder: `sea-query` 1.0 (`backend-sqlite`).** Queries are constructed once with typed table/column
   identifiers and bound through a thin `sea_query::Value` adapter on both D1 and `rusqlite`.
3. **Password hashing: client-side Argon2id in Rust/WASM (`packages/account`) + server-side HMAC-SHA256.** The browser
   derives a 32-byte key with Argon2id (`m = 19456 KiB, t = 2, p = 1`) and deterministic salt
   `SHA-256("botzin-account-v1:" || canonical_username)` and sends the base64url key over TLS; the plaintext password
   never leaves the browser. The Worker generates a random 16-byte `user_salt`, stores
   `HMAC-SHA256(ACCOUNT_PEPPER, user_salt || key)`, and verifies in constant time (~0.1 ms CPU).
4. **Sessions: Lucia `auth_session.ts` scheme.** Token `id.secret` (80-bit lowercase base32 id, 32-byte base64url
   secret stored as SHA-256), 30-day inactivity expiry refreshed at most hourly to stay well under D1's 100k writes/day
   cap, `HttpOnly; Secure; SameSite=Lax; Path=/api/account` cookie, plus same-origin CSRF checks and per-username
   throttle in D1 (with optional Cloudflare `LOGIN_LIMITER` per-IP binding).

## Why

- **D1 vs Durable Object SQLite vs KV vs self-hosted Postgres:**
  - **D1** is serverless SQLite (`INV-PLATFORM-004`, `INV-DATA-002`), supports standard SQL migrations via
    `wrangler d1 migrations apply`, and gives 100k row writes/day and 5M reads/day on the free plan.
  - **Durable Object SQLite** is single-actor sharded storage with the same free-plan row limits; account lookups by
    unique username and session id fit a single relational SQL database more naturally without routing/sharding glue.
  - **Workers KV** allows only 1,000 writes/day on the free plan and is eventually consistent, making it unsuitable for
    sessions, unique username registration, and login throttling.
  - **Self-hosted Postgres** violates `INV-PLATFORM-004` (requires operating a server) and adds connection-pooling
    overhead from edge Workers.
- **`sea-query` vs plain SQL strings:**
  - **`sea-query`** keeps column/table names typed in one place, emits `?` placeholders cleanly for SQLite/D1 and can
    swap SQL dialects (e.g. Postgres/MySQL builders) alongside a new `SqlExecutor` adapter without rewriting queries
    (`INV-DATA-002`). Its core crate is pure Rust and compiles cleanly to `wasm32-unknown-unknown`.
  - **Plain SQL strings** have zero dependencies, but spread raw table/column literals across queries and tie SQL syntax
    directly to SQLite.
- **Client-side Argon2id + server HMAC-SHA256 vs server PBKDF2 / server Argon2id:**
  - **Server Argon2id** in WASM exceeds the 10 ms free-plan CPU budget (Error 1102).
  - **Server PBKDF2** is capped at 100,000 iterations in `workerd` (below OWASP's 600,000) and still risks the 10 ms CPU
    limit.
  - **Client-side Argon2id + server HMAC-SHA256** keeps server CPU under ~0.1 ms while requiring an attacker with a
    leaked database to pay full Argon2id cost per password guess (plus defeating the `ACCOUNT_PEPPER` secret).

## Consequences

- The client-derived key is password-equivalent in transit, so the API must only be served over HTTPS and never log
  request keys.
- Because the server never sees the plaintext password, upgrading KDF parameters requires a client release (tracked via
  `kdf_version` on the `accounts` table).
- No email is collected, so lost passwords cannot be recovered (open owner confirmation in `T-509`).
- Moving to another SQL database (`INV-DATA-002`) requires only implementing `SqlExecutor` for the new database and
  providing its migrations/seed.
- `worker` 0.9 calls the runtime's `tracing` API, so the account worker needs a recent `workerd`: `apps/accounts` pins
  wrangler 4.169 and compatibility date 2026-11-01 (the directory worker keeps its own pin). With wrangler 4.113 every
  request hung.
- The session is an HttpOnly cookie on the game's origin; the account routes must stay same-origin with the game
  (forwarded by the directory worker's optional `ACCOUNTS` service binding).
