# T-148: Re-bless the Classic row 1 readback golden after T-144

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `bun run e2e/classic.ts --bless --rows 1` has run once from a clean tree at or after the T-146 commit, writing `work/t-091/classic-golden-{shot,tick0}.*`; (2) the new `tick0` and `shot` frames, saved as PNG under `work/t-148/`, show what the post-T-144 sim states: at tick 0 two bots per player and no mounted weapon (row 58), and for `shot` the scripted shot with SingleCannon mounted. The worker lists the entity snapshot next to each PNG, and the orchestrator inspects the PNGs; (3) `test:classic` passes 10/10 with no `--bless`, run twice so it is stable to within 1 LSB; (4) the completion line passes. An orchestrator-approved oracle change: the evidence moved (T-144 changed the scene), not the renderer.
- **Attempts:** 1/3
- **Depends on:** T-144, T-146

## Objective

Classic row 1 compares the port against its own golden. That golden was blessed at 13:53 on 2026-11-07, before T-144 changed the scene, so it fails at HEAD (T-146 notes).

## Done when

- [x] Every oracle item passes

## Notes / evidence

- **Orchestrator review (2026-11-07).** Item (2) said "two bots per player". That wording was wrong: match-rules row 9 allows 1 or 2 bots per player, and the readback setup uses 1 each. The snapshot of 2 `Bot01Shape` bots in all is therefore right. The orchestrator inspected `work/t-148/tick0.png` (one bot in view, unarmed, nameplate drawn) and `work/t-148/shot.png` (the bot with SingleCannon mounted, the shot in flight). Both match the entity JSON. `classic-1.log` and `classic-2.log` show 10/10, with row 1 at 0 LSB on both runs.

## Questions

## Attempt log

### Attempt 1 (Sonnet)

- Ran from HEAD 4a0dc65 (clean tree): `bun run e2e/classic.ts --bless --rows 1` (`work/t-148/bless.log`): blessed shot at tick 234, tick0 at tick 0 (`work/t-091/classic-golden-*`).
- `bun run test:classic` twice (`work/t-148/classic-1.log`, `classic-2.log`): 10/10 PASS both; row 1 max channel delta 0 LSB on both views, both runs.
- PNGs: `work/t-148/shot.png`, `work/t-148/tick0.png` (from the golden .rgba via PIL). Entity snapshots: `work/t-148/shot.entities.json`, `work/t-148/tick0.entities.json`, from `work/t-148/snap.ts` (same steps as `e2e/readback.ts`).
- Entities: tick 0 has 2 bots (Bot01Shape), both `mountedWeapon` null; shot has the same 2 bots, one with SingleCannon, plus 1 projectile (SingleCannon). The snapshot holds 2 bots in all, not two per player; the orchestrator should check that against the oracle's "two bots per player" wording (`HYPOTHESIS`: one human player plus one opponent).
- Completion line: PASS (`work/t-148/completion.log`: lint, format:check, typecheck, test; 50/50 tasks). Positions are in `curr.position`.
