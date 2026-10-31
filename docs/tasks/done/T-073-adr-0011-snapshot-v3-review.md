# T-073: Review snapshot v3 against ADR 0011

- **Goal:** G3
- **Agent:** re-architect (independent of T-063's worker)
- **Oracle:** ADR 0011 carries a dated, reviewed note accepting or changing snapshot v3 (entity stride 64; `f32 health` at 56, `f32 maxHealth` at 60; projectiles 0/0; HUD keyed by bot id), per `adr/index.md`; if the layout changes, `packages/snapshot` tests and e2e and `pnpm --filter @botzin/game test:e2e` still PASS
- **Attempts:** 0/3
- **Depends on:** T-063 (done)

## Objective

T-063's proposal: `work/t-063-adr-note.md`.

## Questions

## Attempt log

### Attempt 1 (re-architect, 2026-10-30): PASS

- Decision: keep T-063's snapshot v3 (`f32 health` 56, `f32 maxHealth` 60, stride 64, projectiles 0/0, HUD keyed by
  bot id). Recorded as ADR 0011 "Refinement note (2026-10-30, T-073)"; Decision 3 tables and status line updated;
  `adr/index.md` row updated; glossary gains **Bot health**.
- Checked: health computed in `packages/sim/src/render.rs`, the shell only copies it; no offset moved; reader takes the
  stride from the header; discrete per tick, no interpolation impact (ADR 0006, 0010). No code changed.
- Noted: a bot made by `create_bot` on respawn gets a new entity id, so its HUD row key changes; revisit trigger in
  the note.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0011 carries a dated refinement note (T-073) accepting snapshot v3 unchanged; no layout change,
  so the T-063 test results stand. Revisit trigger: a respawned bot with a new entity id changes its HUD row key.
