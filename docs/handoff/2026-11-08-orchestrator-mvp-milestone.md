# Orchestrator session, 2026-11-08: the MVP milestone passes; the real-GPU check waits for the owner

The orchestrator `/loop` ran up to three workers (Sonnet `re-analyst`, Opus `re-architect` for blocked and last
attempts). It stopped because the one stop condition left, the owner's real-GPU check in Claude in Chrome, cannot run
without the owner at the machine. Every finished task is committed (24 commits since `55655b5`). No worker, dev server
or browser is left running.

## Stop condition

| #   | Condition                                                       | State                                         | Evidence                                                                                                                                                                    |
| --- | --------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `test:e2e:mvp` 7/7 twice, 2 players x 2 bots                    | **Met** on `4c1faa0`                          | `work/final-mvp-5.log`, `final-mvp-6.log` (four bots at each page's start)                                                                                                  |
| 2   | `test:e2e`, `test:classic` 10/10, completion line               | **Met**                                       | `work/final-e2e.log` 165/165 and `final-classic.log` 10/10 on `0c5e839` (since then only `e2e/mvp.ts` and docs changed); completion line on `4c1faa0` (`work/final2-*.log`) |
| 3   | Owner's real-GPU check: no rAF interval above 12 ms, heap bound | **Pending the owner**                         | See "Open"                                                                                                                                                                  |
| 4   | No MVP task open                                                | T-158 only, waiting on condition 3's rAF half | `docs/tasks/open/T-158-frame-stalls-and-allocation.md`                                                                                                                      |

## What landed

| Task         | Result                                                                                                              | Commits                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| T-159        | Two bots per player by `?bots=1\|2` (default 1, `gamelobby.cs:25`)                                                  | `72a85db`                                             |
| T-157        | Wind arrow: the 3D `windarrow.dts`, turning with the camera (`bin:0x4e8f60`)                                        | `ebc702f`                                             |
| T-156        | NOVICE/ADVANCED/PRO by `?difficulty=` and the trajectory aid (`bin:0x4e7830`)                                       | `80b9f2e`                                             |
| T-160        | Radar (`GuiRadarCtrl::onRender`, `bin:0x560570`)                                                                    | `1708bfc`                                             |
| T-161        | Player list, F2; debug panels start collapsed                                                                       | `260817f`                                             |
| T-164        | Match scenarios: spawns, facing, wind, starting round (`?scenario=`, `window.botzin.scenario`)                      | `c7a45e7`                                             |
| T-163        | HUD weapon name; the 44 vs 22 KM/H wind figure was the capture, not the port                                        | `51d7483`                                             |
| T-162        | Faster validation: e2e ~285 s (was 467-582), Classic 44 s (was 105), cached `pnpm test` 10 s                        | `87b44d7`                                             |
| T-154        | Projectile: particle wind, trail origin, exact 8-bit additive pass (ADR 0022); matched by the mean of five launches | `0c22865`, `0a9ce0f`, `0726381`, `c32d39d`, `2c23abd` |
| T-153        | Milestone: aid-guided scripted aim; approved `mvp.ts` edits for the 2x2 match                                       | `0d6f175`, `add1e46`, `05c3520`, `4c1faa0`            |
| T-158 (part) | Allocation cuts (frames identical); real-clock bound 3 to 2.2 MB/s                                                  | `0c5e839`                                             |

Rule and process changes: agent-browser sessions muted; reuse frames under `work/*/`; one lock order (heavy, then
e2e); narrow checks while iterating; the orchestrator commits under both locks so no suite starts mid-hook.

## Decisions made this session

- **The ~1.1 s WebGPU stall** is Chrome's WebGPU presentation on this host (a bare WebGPU clear loop shows it; WebGL2
  does not). Owner: noted and skipped.
- **Heap bound (owner delegated, orchestrator decided):** at most 128 KB per drawn frame plus at most 2.2 MB/s
  real-clock, measured on the dev server's match (the production build has no match), enforced by
  `e2e/allocation.ts`. Why: three r186 spends ~1 KB per draw on 37 draws, so 1 MB/s at 240 Hz (about 4 KB a frame) is
  out of reach of app code. The 1 MB/s goal moved to post-MVP T-165.
- **HUD scope (owner):** radar and player list are MVP; chat is not.
- **T-154 oracle:** random effects are measured by the mean of five launches per side.

## Open

1. **The owner's real-GPU check (stop condition 3, rAF half; closes T-158).** Claude in Chrome runs in Helium and
   opens its tab as a background tab, throttled to 1-2 fps. KDE Plasma on Wayland has no input tool here (no ydotool),
   so the orchestrator cannot make it the active tab. Recipe: `astro dev --port 4399`, open `/?match` in the Claude in
   Chrome tab, click it so it is Helium's active tab, raise the window (`work/orch-kwin/activate.sh "Botzin - Helium"`),
   confirm p50 about 4.2 ms, then record 10 s after the first 3 s: rAF intervals over 12 ms (excluding the ~1.1 s WebGPU
   stall, which a bare WebGPU page also shows) and heap per drawn frame. Notes in
   `memory reference-chrome-gpu-timing`.
2. **Changes in the tree that are not from this loop:** `packages/fonts/`, `docs/fonts/`, `docs/upscaling/`, and edits to
   `docs/index.md`, `docs/architecture/workspaces.md`, `docs/research/asset-formats.md`, `binary-survey.md`,
   `pnpm-lock.yaml`, `.prettierignore`. Left uncommitted; the owner did not say whose they are.
3. **Known flakes:** the inspector interpolation e2e row (passes on rerun); Classic row 9 (restart memory) when a field
   item respawns inside the settle window.

## Owner questions

- Whose are the font and upscaling changes in the tree, and should they be committed?
- When you are at the machine: run the real-GPU check (or click the Botzin tab and tell the orchestrator), so T-158 and
  the MVP can close.

## Next 3 tasks

1. The owner's real-GPU check, then close T-158 and the MVP.
2. T-165 (post-MVP): a fixed binary sim snapshot and fewer draw calls, toward 1 MB/s at 240 Hz.
3. T-132 (on hold until the MVP): the preset switch and bloom.

## Addendum (same day): stop condition 3 met, MVP done

On the owner's suggestion the orchestrator ran the real-GPU check in a **headed agent-browser** on the real display,
which opens in front (no tab switching needed; adapter `nvidia / ampere`). Plain match, five 10 s runs after 3 s:
p50 4.20 ms in all; runs 2-5 have no rAF interval above 12 ms (run 1, first after launch, missed one vsync twice at 16.7
ms); net heap growth 0.91 to -0.50 MB/s, 62.6-64.9 KB per drawn frame. Fire match: one 24.9 ms first-shot compile on the
first run only. Details in `docs/tasks/done/T-158-frame-stalls-and-allocation.md`. T-158 is done, so all four stop
conditions hold and no MVP task is open. Recipe for next time: `agent-browser --session <s> --headed` with
`AGENT_BROWSER_ARGS` `--mute-audio`, `--enable-unsafe-webgpu`, `--ozone-platform=wayland`, `--enable-features=Vulkan`.

## Addendum 2 (same day): three owner-reported fixes

| Task  | Fix                                                                                                                                       | Commit    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| T-166 | Only the turn client's bot takes move input from the first turn (a hot-seat match moved the other team's bot on turn 1)                   | `b300461` |
| T-167 | The camera holds the impact point until the next turn (about 4 s for SingleCannon), as the original                                       | `6145683` |
| T-168 | "Get Ready / <name>!" and "Row N of M" at each turn start, "Fim de jogo" at a one-client game's end, in the original's orange Impact font | `9268207` |

Checked together on the combined tree: completion line, `test:e2e` 165/165, `test:classic` 10/10, `test:e2e:mvp` 7/7
twice (`work/final3-*.log`). Open from these: the orbit camera's orientation after impact and the 7 px horizontal offset
of the turn messages stay recorded in their task files.
