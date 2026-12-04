# `@botzin/accounts`

Optional account service running on Cloudflare Workers (Rust / `workers-rs`) and D1 (SQLite), following
[`docs/specs/networking/accounts.md`](../../docs/specs/networking/accounts.md) and
[`docs/adr/0060-optional-accounts.md`](../../docs/adr/0060-optional-accounts.md).

## Secrets and environment

- `ACCOUNT_PEPPER` (required in production): high-entropy secret used as the HMAC-SHA256 key over
  `user_salt || client_key`. Configure in Cloudflare with `wrangler secret put ACCOUNT_PEPPER`.
- `ENVIRONMENT=development`: enables a fixed development pepper locally when `ACCOUNT_PEPPER` is unset. Never set
  `ENVIRONMENT=development` in production.
- `TURNSTILE_SECRET_KEY` is required for registration, login and password recovery outside explicit development.
- `DB`: Cloudflare D1 database binding (`migrations/` applied via `wrangler d1 migrations apply botzin-accounts`).
- `LOGIN_LIMITER` (optional): Cloudflare Rate Limiting binding for per-IP login throttling.

- `ACCOUNT_SITE_URL` and `EMAIL_ADAPTER`: the site that mailed links (password reset, e-mail verification) point to, and
  the e-mail adapter. Registration needs an adapter: without one `register` answers 503 `email_unavailable`. Without
  `ACCOUNT_SITE_URL` the worker builds links only for a loopback request origin (local development), never for a
  forged `Host`.
- `PUBLIC_ASSETS_BASE_URL` supplies the game CDN’s assets directory. Both e-mails load their pinned artwork from
  its sibling `email/` directory. Local development can omit it to serve the crops through the account Worker.

## E-mail verification

A new account is stored unverified and cannot log in until its owner opens the link sent to its address (24 hours,
one use); the link also logs the player in. Earlier accounts count as verified (migration
`0004_email_verification.sql`). Routes and rules: [`accounts.md`, "E-mail verification"](../../docs/specs/networking/accounts.md#e-mail-verification).
The `verify-email` message is authored in `packages/email-templates` and generated into `src/email/templates/generated/`.

## Commands

```sh
pnpm --filter @botzin/accounts test      # Native cargo test against rusqlite + migrations
pnpm --filter @botzin/accounts build     # Builds the wasm32 worker bundle via worker-build
pnpm --filter @botzin/accounts lint      # cargo machete, licences, deny, clippy (native + wasm32)
pnpm --filter @botzin/accounts typecheck # cargo check (native + wasm32) + rustdoc
```
