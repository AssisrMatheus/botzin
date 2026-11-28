# T-507: Optional accounts and the login screen

- **Goal:** G5 (hosting), with G1 UI
- **Agent:** re-architect (orchestrator, main loop)
- **Oracle:** every child task's oracle passes, then an independent validator run over the parent's Done-when list
- **Attempts:** 0/3
- **Depends on:** T-506

## Objective

The game opens on the original's login screen, drawn after the Portuguese v1.16 art in both languages. Players may
log in with a username and password, create an account, or continue as a guest. An account owns the whole player
profile. Playing never needs the account service.

## Done when

- [x] T-508 account core (Rust rules and client key derivation) passes its oracle
- [x] T-509 account worker (Rust on Cloudflare Workers, D1) passes its oracle
- [x] T-510 login screen, guest icon and nickname-editor login button (packages/ui, stories) pass their oracle
- [x] T-511 game integration (first screen, share-link guests, profile sync, directory forward) passes its oracle
- [x] With no account service, the login screen shows OFFLINE and the guest path plays as before
- [x] ADR and spec written; `docs/specs/game/classic-menu.md` exception 1 updated

## Notes / evidence

- Original screen: `originals/scripts/decompiled/base/client/ui/loginGui.gui` (v1.17 English layout) and the v1.16
  Portuguese art `originals/game-pt-br/lang/pt-br/base/client/ui/menu/login/bg_login.png` (buttons NOVA CONTA,
  SAIR, LOGIN). Captures: `work/openmase-local/evidence/openmase-01-login.png`, `offline-01-login.png`.
- Owner, 2026-11-28: the look follows the Portuguese screen in both languages; buttons that cannot work in a browser
  (SAIR/EXIT, the close box) are left out; NEW ACCOUNT now creates an account in the port.
- Owner, 2026-11-28: logging in replaces every local profile field with the account's, for every field present and
  future; a share-link visitor without a session joins as a guest; Cloudflare free plan only, Rust first, no
  Postgres.

## Questions

## Attempt log

### Validation (2026-11-28, re-architect validator, Claude Opus 5.5)

PASS. Oracles rerun by the validator: `@botzin/account` 7+2, `@botzin/accounts` 7 and lint, `@botzin/ui` 457,
`botzin-classic-menu` 21, `apps/game` `src/account` 7 and classic-menu DOM 70, classic-directory `worker.test.ts` 9,
doc-links 0 broken; frames in `work/accounts/frames/` viewed. Report: `work/accounts/validation.md` (main tree).
Findings fixed after the pass: offline logout no longer drops the local session; `botzin.player-settings.v1` and
`botzin.lobby.profile.v1` moved into the profile namespace. Left as notes: the per-username throttle is
read-then-write (parallel attempts can pass 5 before the lock; the optional per-IP limiter narrows it), and
concurrent PATCHes may share a revision number (last write wins).
