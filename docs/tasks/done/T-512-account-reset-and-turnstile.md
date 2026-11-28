# T-512: Password reset by e-mail and Turnstile for accounts

- **Goal:** G5
- **Agent:** re-architect (orchestrator, main loop)
- **Oracle:** every child task's oracle passes, then an independent validator run over this Done-when list
- **Attempts:** 0/3
- **Depends on:** T-507

## Objective

Accounts get an optional e-mail used only for password reset, sent through a swappable e-mail adapter, and Cloudflare
Turnstile guards register, login and forgot. Contract: `docs/specs/networking/accounts.md` ("Bot protection",
"Password reset", "E-mail adapters").

## Done when

- [x] T-513 worker (Rust) passes its oracle
- [x] T-514 templates pass their oracle
- [x] T-515 login screen modes, Turnstile widget, game wiring and deployment pass their oracle
- [x] Production: D1 `botzin-accounts` migrated, worker deployed with its secrets, the directory worker bound to it

## Notes / evidence

- Owner, 2026-11-28: D1 and Turnstile ("hidden until necessary", as `../odinlite-game` does Turnstile); e-mail for
  password reset only, MJML + EJS as in `../odinlite-game/packages/email-templates`; the provider is chosen later
  (Cloudflare Email Sending on Workers Free sends only to verified addresses), behind an adapter pattern.
- Created 2026-11-28: D1 `botzin-accounts` (3282635e-e2fd-4d8d-b808-a433fc43dcb7, ENAM); Turnstile widget
  `botzin-accounts`, managed, domain `botzin.assisr.com`, site key `0x4AAAAAAGXgNguWxgcMc5hr`; worker secrets
  `ACCOUNT_PEPPER` and `TURNSTILE_SECRET_KEY`.

## Questions

- E-mail provider (Resend free tier, or Cloudflare Email Sending on Workers Paid): owner to choose.

## Attempt log

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/accounts` 17 and lint, `@botzin/account` 2, `@botzin/email-templates`
4, `LoginScreen.test.tsx` 10, `apps/game` `src/account` 7 and `login-screen.dom.test.tsx` 2; production health 200
and `email/x/logo.png` a 160x46 PNG; no PNG derived from the originals tracked. Report:
`work/accounts/validation-t512.md` (main tree). Left as notes: `forgot` answers after the database write and the send
(a timing difference reveals an account with an e-mail); two concurrent resets with one token race (only the token
holder can, last write wins); Turnstile does not check the hostname.
