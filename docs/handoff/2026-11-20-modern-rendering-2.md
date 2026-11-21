# Handoff 2026-11-20: Modern rendering, session 2 (stopped at the usage limit)

> **Status:** Session note, final. Milestone parent: [`T-450`](../tasks/open/T-450-modern-rendering.md).

No agent is running. Everything merged is on `modern-rendering` (worktree `work/wt/modern`), nothing on `main`.

## Merged this session

T-461 liquids, T-464 probe GI, T-463 local lights (ADR 0055), T-465 particles, weather, texture filtering and view
distance, T-462 volumetrics, the third attempts of T-454 and T-455, the Classic fog lever fix, and the first batch of
validator fixes (`modern/fix-a`). Validator report: `work/t-450/validator-wave-b.md`.

All-highest GPU frame at 2560x1440, 120 frames, shared machine (`work/t-450/fix-a/`): world_1 6.02, swamp 6.90,
metalworld_2 9.10, iceland 6.86 ms median; budget 12.5 to 14.3 ms. All four sinks draw with a clean console.

## Not merged

- `modern/fix-b` (worktree `work/wt/modern-fix-b`, **uncommitted**, agent stopped mid-work): the validator's clouds and
  liquids defects (swamp wash-out at Clouds `ultra` with Modern fog, Clouds `low` sky check, world_4 hatching, ultra
  foam leak, shore foam and lava look, water compute on maps without water, the horizon guard, the SSAO bar). Its
  state is unreviewed: read the diff and the task files' Attempt logs before trusting any of it.
- `modern/close` (worktree `work/wt/modern-close`): T-466 part 1 was started and stopped at once; nothing done.

## Next

1. Finish and merge `modern/fix-b` (base `2a2f85e`; expect conflicts with the later merges).
2. T-466: Classic suite and default e2e on the merged tree, a match at all-highest on world_1, iceland and swamp,
   allocation profile, restart memory, the handoff-1 known issues; then one batched validator over everything.
3. Open look items for the owner: god rays do not read on real maps (T-462), lava crust, iceland brighter at GI
   `ultra`, the bounce's default intensity, puddles at default coverage.

## Environment

- New worktrees need `--link work/assets work/cdn work/converted work/scripts work/sim`.
- Default Node v24.22.2 has no `agent-browser`: put `~/.local/share/fnm/node-versions/v24.20.0/installation/bin` first.
- Give each agent its own dev-server port; harness runs collided on 4341 and 4342.
