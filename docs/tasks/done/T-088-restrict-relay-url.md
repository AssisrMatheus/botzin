# T-088: Restrict which relay a match link can select

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `apps/game` accepts a relay only from a configured allowlist (build-time
  `PUBLIC_BOTZIN_RELAY_URL` and an explicit allowlist variable), and a `?relay=` value outside it is refused with a
  visible message and no connection attempt; (2) a unit test in `apps/game/src/net/` covers allowed, refused and
  malformed values, and an e2e check shows a crafted link opens no socket to the foreign host; (3) `pnpm --filter
@botzin/game test:e2e:relay` and the P2P e2e still pass; (4) `.env.example` and the networking spec document the
  variables.
- **Attempts:** 1/3
- **Depends on:** T-085 (done).

## Objective

Stop a crafted match link from sending both players' traffic (and IP addresses) to a relay the attacker controls.

## Done when

- [ ] Allowlist enforced; tests and e2e pass; docs updated

## Notes / evidence

Raised by the ADR 0013 review (`docs/tasks/done/T-085-relay-transport.md`, "Oracle review"). Related follow-up from
the same review, no task yet: a host-only mode in `tooling/rust-gate` instead of `rust-gate cargo`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** normalized exact URL allowlist from the default and `PUBLIC_BOTZIN_RELAY_ALLOWLIST`; reject before
  connecting and show the existing HUD error. Added unit and agent-browser socket-spy coverage, and configuration docs.
- **Oracle:** PASS: game unit tests 109 pass; relay e2e 9 checks pass (foreign socket attempts 0, refusal visible),
  P2P e2e 8 checks pass. The relay match and P2P match reached ticks 714 and 711 with equal hashes, respectively.
- **Completion line:** lint and format pass; typecheck stopped on the concurrent `tooling/trace-capture/src/gdb.rs:207`
  rustdoc unresolved link `crate::evrec`. Game typecheck and separate `pnpm test` pass. The initial relay e2e spy
  counted Vite's own socket; it now checks the foreign host specifically and passes.
- **Next:** independent oracle review and task-state/handoff updates by the orchestrator; those files are outside this
  attempt's authorized write scope.

## Closed (2026-10-30, orchestrator)

PASS on re-run: `pnpm --filter @botzin/game test` 109 pass; `test:e2e:relay` `PASS game e2e` with "untrusted relay is
visibly refused before a foreign socket attempt" ok (the only socket opened is the allowed local relay).
