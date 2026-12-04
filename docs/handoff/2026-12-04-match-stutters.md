# Match stutters

> **Status:** Built

T-552 records a match's frame times beside its game events, network requests and GPU pipeline creations, and removes the first-use compiles that caused long frames. The owner's case is a guest room of Pro CPU seats at the onboarding "Modern graphics" preset with Ultra textures. The task stays open: two residual compiles and one weak frame comparison remain.

## Measurement

The debug build's `window.botzin.stutter` capture writes JSON lines, and `bun run test:stutter` plays the owner's room and saves them. `test:stutter:analyse` lists the frames after each event and audits every pipeline by cause, split into loading and play. `--mode teleport` plays a sandbox room that teleports and respawns. The harness fails on any WebGPU error in the console. [Measurement spec](../specs/game/scenes/validation.md#measurement)

Almost every long frame followed a pipeline first compiled during play. In the 420-second run, pipelines created during play fell from 403 to 34, frames over 40 ms from 29 to 4, and the longest frame from 280 ms to 71 ms. Center-print glyph sheets went from 288 requests during play to none. Loading grew from 21.4 to 26.9 seconds, which the owner accepted on 2026-12-04.

## What changed

- The whole roster's weapons, projectiles, combat effects, items, drones and scenery load before the warm-up and compile in its stage, with no time budget. [Shader warm-up](../specs/game/engine/shader-warm-up.md)
- The output graph stays fixed during play, and lit materials sample ambient occlusion as a plain texture.
- Dead bots and drones are parked and reused, and a fading bot draws a kept transparent twin. Kept and parked views survive a restart and are freed when the match is disposed.
- Center-print sheets load once per page in anonymous CORS mode.

Compiling a loaded shape against the scene pass during play paced the frame at 30 Hz for several seconds around each explosion, with WebGPU usage-conflict errors from the local-lights pass. That compile was removed; why it stalls presentation is not determined.

## Open

- A deep-water death compiles the river surface once per crossing, because flipping the drawn side releases the other side's pipeline.
- A weapon's projected-shadow bitmap compiles the first time a live bot draws it.
- The second validator pass failed the look check: one repeat of the base capture cannot bound run-to-run noise for the shot and underwater frames. The teleport fade is bit-identical. More repeats per side are owed.
- Classic row 1 fails at 21 and 22 LSB on the commit before this work as well; its golden needs the owner.
- No Classic or default e2e closing suite ran on the final commit.

Logs, reports and frame pairs live under `work/stutter/` (`before/`, `after/`, `pacing/`, `round2/`, `validator.md`, `validator-2.md`).
