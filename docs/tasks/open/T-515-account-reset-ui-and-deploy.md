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

- [ ] `LoginScreen`: modes login, register (+ e-mail row), forgot, reset; captcha slot; stories and tests
- [ ] `apps/game`: Turnstile loader, session flows (forgot, reset, e-mail), `#reset=<token>` read at the page boundary
- [ ] Directory worker bound to `botzin-accounts`; CI migrates and deploys the account worker; site key in the build
- [ ] `cloudflare` e-mail adapter with the `send_email` binding; test e-mail delivered

## Notes / evidence

Sending domain `botzin.assisr.com` onboarded to Email Sending (DKIM, SPF and DMARC on `cf-bounce` / `_dmarc`), and
`adowtatepmar@gmail.com` is a verified destination address (owner allowed test e-mails there, 2026-11-28).

## Questions

## Attempt log
