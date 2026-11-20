# T-423: Portuguese wording and bitmaps from the original's PT-BR build

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/i18n test` PASS with a new test that fails when a `hud_*`, `Msg*` or `Server_*`
  message of `pt-BR.json` equals its `en.json` text without an entry in a cited "same in both builds" list; every
  changed message traces to a cited string of the PT-BR build in `docs/research/`
- **Attempts:** 0/3
- **Depends on:** T-405 (done)

## Objective

Give `/br/` the original game's own Portuguese: the strings of the PT-BR build for every message that came from the
original, and its text-bearing UI bitmaps as the reference for the Portuguese look.

## Done when

- [ ] The PT-BR build's strings recovered from a copy under `work/` (scripts, `.dso`, `lang`, `lang.bin`, and
      `botzin.gll` through REA), with the source of each (file, offset or script path) in a research note
- [ ] Every `hud_*`, `Msg*` and `Server_*` message in `packages/i18n/messages/pt-BR.json` carries the original's
      Portuguese; a message the PT-BR build leaves in English is listed with its evidence
- [ ] Inventory of UI bitmaps that differ between the English and PT-BR builds (path, size, hash, whether the port
      draws it); for the ones the port draws, the `/br/` page shows the PT-BR bitmap, or a follow-up task is filed
      with the exact list when that needs pack or atlas work outside this task's paths
- [ ] Oracle passes

## Notes / evidence

- Owner, 2026-11-20: the PT-BR version is installed at
  `vendor/Botzin!!! PT-BR/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/`; use REA for the game strings and
  the UI bitmaps in that directory as the reference for the Portuguese version.
- `vendor/` is read-only; analyse copies under `work/t-423/` (INV-ORIGINALS-001). Original assets may be committed
  only under `originals/` through Git LFS, never executables (INV-ORIGINALS-005).
- Write paths: `packages/i18n/`, `docs/research/`, `originals/` (PT-BR assets only), `work/t-423/`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
