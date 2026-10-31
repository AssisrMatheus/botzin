# T-074: Promote T-047's findings to research and glossary

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `research/physics.md` records the x87 extended-precision finding (gravity double `bin:0x7228a8`, `PlaneF::intersect` `bin:0x5729d0`, hit-point interpolation `bin:0x5a62a0`), the stubs T-047 left with their tasks, and the sim being the single implementation that `ballistics-ref`/`damage-ref` re-export; the glossary gets the terms T-047 suggests; `cite-check` PASS
- **Attempts:** 1/3
- **Depends on:** T-047 (done), T-072 (also edits `physics.md`)

## Objective

Source: `work/t-047-mail.md`, `docs/tasks/done/T-047-projectile-damage-in-sim.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Claude)

- **Tried:** added "x87 extended precision and the single implementation" to `docs/research/physics.md` (finding, `bin:0x7228a8`,
  `bin:0x5729d0`, `bin:0x5a62a0`, sim as the one implementation re-exported by `ballistics-ref`/`damage-ref`, stub table with tasks;
  muzzle fit and 500 ms delete as `HYPOTHESIS`); marked the old 0.000237 and ~0.1 numbers and the "no x87 parity" statements obsolete;
  glossary: `BallisticFlight`, `x87 model`, `Muzzle fit`, replaced the `Stub flight` row.
- **Oracle:** PASS for my files. `lint:root` clean, prettier applied. `cite-check`: 1 failure among 490 script citations, none mine:
  `docs/research/sim-core.md:68 script:base/server/weapon.cs:127 "VectorScale(%front, -0.05)"` (`sim-core.md` belongs to another worker). I fixed
  two malformed pre-existing citations in `physics.md` (lines 436 and 575, now `radiusDamage.cs:27` and `game.cs:620`, checked against `work/scripts/decompiled`).

### Review: 2026-10-30, orchestrator (pending)

- `physics.md` and glossary edits done; `cite-check` fails only on `docs/research/sim-core.md:68` (T-077's in-progress
  edit). Re-run cite-check when T-077 finishes; close then.

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS: `physics.md` and glossary updated; `cite-check` PASS (491) after the `sim-core.md` citation fixes.
