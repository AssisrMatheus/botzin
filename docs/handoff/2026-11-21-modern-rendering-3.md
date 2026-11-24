# Handoff 2026-11-21: Modern rendering, session 3 (paused by the owner, merged to main)

> **Status:** Session note, final. Milestone parent: [`T-450`](../tasks/open/T-450-modern-rendering.md).

The owner paused the session ("good enough for the moment") and asked for the branch to be merged and pushed to
`main`. No agent is running. `modern-rendering` at `bb9768e1` plus this note is what landed.

## State

Every phase is built and merged: T-451 to T-457 done; T-454, T-455, T-458 to T-467 open with work landed. The first
final validator pass (`work/t-450/validator-final.md`, tree `e7595332`) failed six tasks; three fix agents and a look
round followed. **The second validator pass was stopped part-way and gave no verdict**, so nothing after `e7595332`
is independently validated: the mixed-levels fix, the AO micro-shadow, the cloud-shadow mask and wind sign, shore
foam, the lava plates, the half-resolution additive pass, ADR 0057's per-map Modern sun and the screen-space god rays.
Its partial evidence is under `work/t-450/validator-final-2/`.

What the workers reported on the final tree (their own runs, not a validator's):

- All-`classic` is pixel-identical on static scenes; Classic suite 10/10 and the default e2e passed on `ec97b6e4`.
- A match plays at the highest settings on world_1, iceland and swamp, 0 console errors (`e2e/modern-match.ts`).
- GPU frame at 2560x1440, everything highest, effects off: 6.6 to 9.4 ms median on five sinks (budget 12.5 ms).
  With the sink's projectile and explosion held: 67 to 115 fps by frame interval; iceland at dusk and one
  metalworld_2 reading sit under 70.
- Port-own allocation at the highest settings 1,570 bytes a frame; restart and settings-cycle memory return to
  baseline.
- The bot-shadow guard passes on five sinks at every level, with the check edited by the worker it judges.

## Open defects

- God rays read as a halo, not beams (froxel shafts and the screen-space pass both tried; T-462, T-467).
- world_4 lava crust still reads orange; a (75, 34, 3) residual has no known source (T-461, T-467).
- metalworld_2 is flat green below the horizon; swamp fog bands by distance are not built (T-467).
- The slat check fails its spread rule at Volumetrics `medium` (T-462); world_4's fog check is 7 to 8 levels off
  at 420 m.
- The large-caster shadow probe fails on world_4 at Shadow `low` (0.883 against 0.8).
- On iceland the bot's shadow looks detached from its feet (the sink places the bot 1.1 m above the ground the
  guard reads): placement artefact or bias, not ruled on.
- A vertical seam at the screen centre on iceland, seen once in a diagnostic frame with ambient off.
- Only SingleCannon has a projectile shape, trail and explosion in the port; other weapons are a glowing ball.
- `STATIC_SUN_SHADOW_BUILT` stays false (recorded in `lighting-shadows.md`).

## Needs the owner

- The look, by eye, against `work/modern-rendering/finals.jpg`: sheets `work/t-467/sheet-r4-*.png`.
- ADR 0057 (Proposed): authored Modern sun directions per map; Classic keeps the mission's sun.
- ADR 0056: ultra GI may spend about 2.6 ms a frame for about 1.3 s on a lighting event.
- Screen-space god rays replaced the march-based shaft composite at Volumetrics `medium` and above.
- From handoff 1, still open: the `src/pages` param read, the one-line shell change for `window.botzin.graphics`,
  the reflective-materials table (retuned in T-467: rougher, albedo-tinted).

## Next

1. Run the second validator pass to the end on the merged tree (brief: the last validator prompt of this session;
   its first report lists the defects and mutations to re-check).
2. One fix round on what it finds, then the open defects above.
3. Close T-454 to T-467 as each passes; then T-450.

## Environment

- Worktrees `work/wt/modern*` are all merged and can be removed with `python3 work/par/worktree.py remove <name>`
  after their `work/` evidence is archived (`work/t-45*`, `work/t-46*`, `work/t-450` hold most of it already).
- New worktrees need `--link work/assets work/cdn work/converted work/scripts work/sim`; default Node v24.22.2 has
  no `agent-browser` (put `~/.local/share/fnm/node-versions/v24.20.0/installation/bin` first); one dev-server port
  per agent; a stale browser session can hold 3 GB of VRAM and kill another run.
- Agents: brief them to run harnesses in the foreground and end a turn only with a final report.

## Iceland snowfall follow-up

T-480 attempt 2 integrates the match's live wind between rendered frames in Classic and Modern.
The reproducible GPU readback is in `work/t-480/wind.ts`. The task's Attempt log records the scheduled
wind reversal, restart check and outstanding independent validation.
