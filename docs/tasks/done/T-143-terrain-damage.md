# T-143: Terrain damage, if the original has it

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/terrain-damage.md` answers from the scripts and binary (cited) whether explosions deform or otherwise change the world_1 terrain or its statics, and how; (2) if they do, the sim ports it (deterministic, allocation-free per tick, GOLDEN hash change explained), the renderer shows it, and a headless sim test checks a shot's crater against the cited rule; if they don't, the page says so with the evidence and the task closes; (3) the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-121

## Objective

Settle whether the MVP needs terrain damage, and port it if the original has it.

## Done when

- [x] Every oracle item passes (answer: no terrain or static damage; close, move to `done/` pending)

## Notes / evidence

- **Orchestrator review (2026-11-07).** The answer is no, from the scripts and the binary (`docs/research/terrain-damage.md`):
  - SingleCannon's projectile and explosion set no decals and make no terrain call.
  - `radiusDamage` searches only `ShapeBaseObjectType`.
  - No script calls a height setter.
  - `botzin.patch.exe` holds none of the stock classes that write terrain heights.
  - The page labels "`Projectile::explode` is stock" as `HYPOTHESIS`, which is acceptable because no SingleCannon datablock sets a decal.
  - No code changes. The completion line passed (worker log). Task closed per oracle item 2's "if they don't" branch.

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

## Questions

## Attempt log

### Attempt 1 (re-analyst)

- Searched every decompiled script for crater, setHeight, deform, terrain, decal, TSStatic damage; read `radiusDamage.cs`,
  `shapeBase.cs`, `singlecannon.cs`; searched `botzin.patch.exe` strings and the stock 1.4 tree.
- Result: no terrain or static change exists. Page: `docs/research/terrain-damage.md`. No code changed.
- Task close (move to `docs/tasks/done/`, progress update) left to the orchestrator: this run could not `mv`.
