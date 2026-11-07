# T-143: Terrain damage, if the original has it

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/terrain-damage.md` answers from the scripts and binary (cited) whether explosions deform or otherwise change the world_1 terrain or its statics, and how; (2) if they do, the sim ports it (deterministic, allocation-free per tick, GOLDEN hash change explained), the renderer shows it, and a headless sim test checks a shot's crater against the cited rule; if they don't, the page says so with the evidence and the task closes; (3) the completion line passes.
- **Attempts:** 0/3
- **Depends on:** T-121

## Objective

Settle whether the MVP needs terrain damage, and port it if the original has it.

## Done when

- [ ] Every oracle item passes

## Notes / evidence

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

## Questions

## Attempt log
