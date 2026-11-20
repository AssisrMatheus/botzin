# T-426: The allocation gate gives the same verdict at 60 Hz and 120 Hz

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/game test:e2e` on the real GPU at the display's present 60 Hz: `PASS game e2e`
  three runs in a row on one key, with no entry added to and no bound raised in `apps/game/e2e/allocation-sites.ts`
  unless the cause found is a real per-frame allocation the owner's rule accepts (then named, with its measurement);
  the planted-allocation control of the gate still fails it
- **Attempts:** 0/3
- **Depends on:** T-419 (done)

## Objective

Find why the e2e allocation check fails when the browser presents at 60 frames per second, and make the check
independent of the display's refresh rate without loosening what it catches.

## Done when

- [ ] Cause named from measurement, not guessed (for example: settle and window are counted in seconds, so at 60 Hz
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

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).
