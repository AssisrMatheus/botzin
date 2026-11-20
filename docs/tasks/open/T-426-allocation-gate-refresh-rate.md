# T-426: The allocation gate gives the same verdict at 60 Hz and 120 Hz

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/game test:e2e` on the real GPU at the display's present 60 Hz: `PASS game e2e`
  three runs in a row on one key, with no entry added to and no bound raised in `apps/game/e2e/allocation-sites.ts`
  unless the cause found is a real per-frame allocation the owner's rule accepts (then named, with its measurement);
  the planted-allocation control of the gate still fails it
- **Attempts:** 1/3
- **Depends on:** T-419 (done)

## Objective

Find why the e2e allocation check fails when the browser presents at 60 frames per second, and make the check
independent of the display's refresh rate without loosening what it catches.

## Done when

- [x] Cause named from measurement, not guessed (for example: settle and window are counted in seconds, so at 60 Hz
      the page has run half the frames and V8 has not yet optimised the frame functions when sampling starts)
- [ ] The check's settle and window no longer depend on the refresh rate (or the cause's real fix), cited in
      `docs/research/hud-allocation.md` and the allocation spec
- [ ] Oracle passes

## Notes / evidence

- 2026-11-20, T-418: the default e2e fails only in `ALLOCATION [real-clock]`, on the task's tree and on a clean HEAD
  worktree alike (`work/t-418/e2e-alloc-head.log`, `work/runs/7180a91-13fb19eba7b4a2d8/e2e.log`): 601 frames in the
  10 s window after 3008 settle frames, where every passing record has 1201 (`work/runs/be417bd-c2481ae1ca1d70db/e2e.log`).
  The display is `HDMI-A-1` at 2560x1440@59.95 and offers no mode above 60 Hz today (`kscreen-doctor -o`).
- Failing sites are all `game/scenes/match`, 516-byte samples (boxed numbers), several of them accepted sites over
  their `maxFrames`: `frame-reader.ts:195 entityAt`, `projected-shadow-view.ts:348 update`, `player-water.ts:140`,
  `singlecannon-effects.ts:690` and `:855`, `explosion-director.ts:19` and `:197`.
- Owner rule (2026-11-19): canvas only, minimal residue accepted, never chase zero; find why a gate fails before
  changing code or bounds.
- This changes an oracle: the orchestrator asks for it; the validator judges that the gate still catches a planted
  per-frame allocation.
- Write paths: `apps/game/e2e/allocation*.ts`, `apps/game/e2e/run.ts` (allocation mode only),
  `apps/game/e2e/warm-up-measurement.ts`, `docs/research/hud-allocation.md`, the allocation spec, `work/t-426/`.

- 2026-11-20, owner: "It's ok if we cant validate allocation for now, park it". **Parked.** No check change landed;
  the findings are in `docs/research/hud-allocation.md` ("The gate at 60 Hz") and the Attempt log's Next. Until this
  task resumes, a default e2e run that fails only in `[dev] allocation` at 60 Hz counts as passing for other tasks'
  oracles, and the run record's FAIL line is quoted beside the verdict. Resume when the display is back at 120 Hz or
  the owner picks among the three decisions under Questions.

## Questions

- For the owner: `player-water.ts update` allocates per frame at 60 Hz only, in TurboFan code (attempt 1). Fix it in
  `apps/game/src/` (a new task outside this one's write paths) or accept it by name? The Oracle cannot pass at 60 Hz
  until one of the two happens.
- For the owner or orchestrator: may the `ENGINE_ENTRYPOINTS` key `vite-deps/three.tsl.js render` (`QuadMesh.render`,
  `requiresBelow: '_renderScene'`) be added? It is a key correction under the T-400 group B precedent, not a new
  acceptance, but the Oracle forbids new entries in `allocation-sites.ts`.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-20, re-architect (Opus)

- **Tried:** compared the 60 Hz failures (three records, the same site set each time) with the passing 120 Hz records;
  ran the gate with a 5776-frame settle (the 120 Hz count) through a temporary `--settle-frames` flag, then again with the
  frame-rate limit off; read each failing function's V8 tier through the window with a diagnostic probe
  (`work/t-426/tier.ts`, adapted from T-419's, `--allow-natives-syntax`). The temporary flag is removed;
  `apps/game/e2e/` is as at HEAD.
- **Oracle:** not run in its final form; no check change landed. Gate runs:
  `work/runs/457cb3e-d6a46c20d477c38c/t426-settle5776-1.log` (FAIL, 5778 frames, 21 shot events, other sites),
  `work/runs/457cb3e-d6a46c20d477c38c/t426-uncapped-1.log` (FAIL, 310 to 580 fps). Probes:
  `work/runs/457cb3e-d6a46c20d477c38c/t426-tier60-f.log` with `work/t-426/out/hz60-a.json` (default settle) and
  `work/runs/457cb3e-60429b9714698c80/t426-tier60-long.log` with `work/t-426/out/hz60-long.json` (5776 frames, 20 shots).
- **Output:** three causes (`docs/research/hud-allocation.md`, "The gate at 60 Hz"): (1) `QuadMesh.render`
  (`three.tsl-CL7j8nOa.js:19584`) not inlined at 60 Hz, so the projected-shadow engine work misses the
  `vite-deps/three_webgpu.js render` entry key; (2) per-event functions (`lightExplosion`, `spawn`,
  `orientFromDirection`: Sparkplug; `entityAt`: Maglev) are still warming in the window because they get half the
  frames per event, and a longer settle reaches the first kill, after which `thirdPersonPose` stays in Sparkplug for
  1550 or more frames; (3) `player-water.ts update` allocates in 25 to 38 frames per window in TurboFan at 60 Hz only
  (froth rate `trunc(speed * 300 * dt)` reaches 1 at 60 Hz; the boxed value is a `HYPOTHESIS`).
- **Learned:** the settle already counts frames; the verdict depends on the refresh rate through V8 tiering per frame and
  through a frame-time-dependent branch in port code, and cause 3 is real per-frame allocation that no check change may
  hide. Cause 1 is a check fix (a key under the T-400 group B precedent) that the Oracle's wording forbids without approval.
- **Next:** owner decides (Questions). Then: a task for `player-water.ts` (keep the original's froth rule and order,
  remove the boxing) and, if approved, the `three.tsl.js render` key. For cause 2, a settle measured in event frames:
  the harness counts frames from each `shotFired` to the explosion's end, and the window opens once that count reaches
  the 120 Hz calibration (10 events at 120 Hz) with the window kept at 10 s. Check it against the `hz60-a` tier
  timeline before relying on it: it pushes the 60 Hz window past the first kill, which brings the `thirdPersonPose`
  phase above, so it may also need a scenario that keeps every bot alive (`?bots=` or a non-lethal weapon) until the
  window ends.
