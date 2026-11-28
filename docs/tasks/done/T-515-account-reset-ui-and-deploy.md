# T-515: Login screen reset modes, Turnstile widget, game wiring and deployment

- **Goal:** G5
- **Agent:** re-architect (main loop)
- **Oracle:** `pnpm --filter @botzin/ui test src/menu/LoginScreen.test.tsx`, `apps/game` `bun test src/account` and the
  classic-menu DOM tests pass; production `GET https://botzin.assisr.com/api/account/health` answers `{"ok":true}`
  after the release; a reset e-mail reaches the verified test address through the `cloudflare` adapter
- **Attempts:** 0/3
- **Depends on:** T-513, T-514 (parent T-512)

## Objective

The login screen gains forgot and reset modes and an optional e-mail at registration, Turnstile renders only when
Cloudflare needs an interaction, reset links open the screen in reset mode, and the release deploys the account worker
behind the directory worker.

## Done when

- [x] `LoginScreen`: modes login, register (+ e-mail row), forgot, reset; captcha slot; stories and tests
- [x] `apps/game`: Turnstile loader, session flows (forgot, reset, e-mail), `#reset=<token>` read at the page boundary
- [x] Directory worker bound to `botzin-accounts`; CI migrates and deploys the account worker; site key in the build
- [x] `cloudflare` e-mail adapter with the `send_email` binding; test e-mail delivered

## Notes / evidence

Sending domain `botzin.assisr.com` onboarded to Email Sending (DKIM, SPF and DMARC on `cf-bounce` / `_dmarc`), and
`adowtatepmar@gmail.com` is a verified destination address (owner allowed test e-mails there, 2026-11-28).

## Questions

## Attempt log

### Attempt 1 (2026-11-28, main loop, Claude Opus 5.5)

- Login screen: forgot and reset modes, optional e-mail row, FORGOT PASSWORD? link, Turnstile slot; the big display
  carries the message of the day (owner) and mode copy in forgot and reset; OFFLINE removed (owner); labels in the
  art's black Ozone 12 regular, pixel rows matching the baked LOGIN/SENHA/LEMBRAR SENHA (y 405..412, 449..456).
- Production: D1 `botzin-accounts` migrated (0001, 0002), worker deployed with `ACCOUNT_PEPPER`,
  `TURNSTILE_SECRET_KEY`, the `send_email` binding and the per-IP limiter; the directory worker binds `ACCOUNTS`
  (`https://botzin.assisr.com/api/account/health` → `{"ok":true}`); CI migrates and deploys the worker.
- Turnstile refuses automated browsers (`navigator.webdriver` true), so the production e-mail path was driven through
  `wrangler dev --remote` (real D1 and `send_email`, Turnstile off for that local session): reset e-mails reached the
  owner's verified Gmail; the owner confirmed the final design in Gmail iOS dark mode (2026-11-28). Test account
  `assis_teste` deleted afterwards (cascade cleared its reset rows).
- Reset e-mail: MJML + EJS in the menus' design language; pictures cropped from the Portuguese art by
  `apps/accounts/build.rs` and served at `/api/account/email/<hash>/`; Gmail dark-mode fixes.

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/accounts` 17 and lint, `@botzin/account` 2, `@botzin/email-templates`
4, `LoginScreen.test.tsx` 10, `apps/game` `src/account` 7 and `login-screen.dom.test.tsx` 2; production health 200
and `email/x/logo.png` a 160x46 PNG; no PNG derived from the originals tracked. Report:
`work/accounts/validation-t512.md` (main tree). Left as notes: `forgot` answers after the database write and the send
(a timing difference reveals an account with an e-mail); two concurrent resets with one token race (only the token
holder can, last write wins); Turnstile does not check the hostname.
