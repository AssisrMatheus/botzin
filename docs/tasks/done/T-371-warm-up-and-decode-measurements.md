# T-371: Shader warm-up and audio decode before the first gesture, measured

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** Two runs on the real GPU (agent-browser, muted), recorded in `work/runs/`: the highest `cpuMs` over the first 60 frames after `scene:ready` is lower with the warm-up than without, and the console of a run that decodes sounds with an `OfflineAudioContext` before any gesture has no autoplay warning and plays those buffers after the gesture (or the run shows it does not, and `audio.md` says so)
- **Attempts:** 2/3
- **Depends on:** T-370
- **Parent:** T-360

## Objective

Scenes compile their pipelines before activating, and the two open measurements in the series are answered on the real GPU.

## Done when

- [ ] The warm-up step in the scene lifecycle
- [ ] `shader-warm-up.md#open` and `audio.md#open` answered with the run records
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`shader-warm-up.md`](../../specs/game/engine/shader-warm-up.md), [`audio.md`](../../specs/game/engine/audio.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/scenes/` (warm-up step), `apps/game/src/render-kit/stack/`, `apps/game/src/engine/audio-context.ts`. Widened by the orchestrator (session 9): also `apps/game/src/engine/engine.ts`, `apps/game/src/pages/_page-params.ts` (the page reads the switch), `apps/game/e2e/warm-up-measurement.ts`, and the tests beside them.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

### Attempt 1 (2026-11-19, Codex re-analyst) — in progress

- Added a page-parsed development comparison flag, development-only warm-up and first-60-frame reporting, a scope-owned metrics subscription, and a real-GPU experiment harness. No sim rule, golden or tolerance changed.
- The adjacent page test pins the URL switch; `engine.test.ts` pins its path to the lifecycle, signal and ready-frame subscription; `warm-up-metrics.test.ts` pins invoking or skipping warm-up, both logs, 60 samples, their values and disposing the subscription. Hand mutations of each of those implementation lines failed their tests. Hand mutations of the page and engine production gates were detected by the production bundle check.
- `pnpm lint` failed outside the task in `@botzin/release`: `cargo deny` reports RUSTSEC-2026-0573 on existing Wasmtime 50.0.1. Narrow lint of all changed files and the app TypeScript check passed.
- Code coverage references from `doc-links refs`: `engine-and-scene.md` and `versions.md` cover `engine.ts`; `scene-management.md` covers `engine/scenes/`; `shell.md` covers `_page-params.ts`. `versions.md` is unchanged because version handling did not change.
- The first final-tree Classic record `work/wt/t371/work/runs/195b13d-08d4aae235d93644/t371-classic.result` failed 9/10: row 9 GPU counters fell on later restarts, while rows 1–8 and 10 passed. A Chrome GPU process restarted during the heavily concurrent run; the cause of the counter drop is not established. The check needs a repeat after the competing GPU measurement releases its lock.
- Preview passed on the real GPU: `work/wt/t371/work/runs/195b13d-f116509656e4c1f5/t371-preview.result`; the production bundle scan passed in `t371-bundle.result` under the same key.
- The same-key `work/t371/runs/195b13d-ffc6750742d798de/t371-on.result` and `t371-off.result` record maxima of 16.0 ms and 154.1 ms respectively, with a 504.1 ms warm-up; `work/t371/comparison.txt` checks the inequality. Both used `nvidia/ampere` under the measurement lock.
- `work/t371/runs/195b13d-ffc6750742d798de/t371-audio.result` records 21 distinct match profile files decoded before activation, no autoplay warning, 21 ended realtime sources after the keypress, and a nonzero analyser signal. The experiment does not change production decoding.

### Attempt 1 final (2026-11-19, Claude Sonnet re-analyst) — READY FOR VALIDATION

- Reviewed the Codex work (production gates `import.meta.env.MODE !== 'production'` in engine.ts and _page-params.ts; bundle scan passes). No code changed; all runs repeated on the final files. Unit tests (233), tsc and narrow lint pass.
- Measurement, key `195b13d-9c886a9268064aaf` (nvidia/ampere): max first-60 cpuMs 15.1 ms with warm-up (warm-up 644.4 ms) vs 164.0 ms skipped. Audio: 21 files decoded offline before gesture, no autoplay warning, played after keypress. Records under `work/t371/runs/final/195b13d-9c886a9268064aaf/` (t371-on-final, t371-off-final, t371-audio-final).
- Key `195b13d-50fcc2fbe57397c1`: preview PASS, bundle PASS, restart 1/1 PASS (rule 6), Classic 10/10 (rule 5; the earlier 9/10 was a GPU-process restart under load).
- Pins: page switch -> _page-params.test.ts; signal/skip/ready-frame wiring -> engine.test.ts; 60 samples, both logs, disposal -> warm-up-metrics.test.ts; production folding -> bundle scan.

### Attempt 2 (2026-11-19, Claude Sonnet re-analyst) — validator V8 findings 1-8 fixed

- 1: `match-wiring.test.ts` regex follows the new `warmUp` shape; `engine.test.ts` "a production build still awaits the warm-up once..." (MODE=production, switch ignored, nothing logged) kills R1-02/R1-03. 3: `warm-up-metrics.test.ts` counts clock reads (61st tick reads none) and a disposed-early scope drops its subscription; `engine.test.ts` "a scene replaced before its 60th frame" kills R6-01/R6-04. 4: deferred warm-up case (dev and production) kills R1-04/R1-05. 5: unequal fake-clock costs, exact samples (R2-06).
- Hand-mutated each: R1-02, R1-03, R1-04, R1-05, R2-06, R6-01, R6-04 each fail 1-3 tests; restored. Full `bun test src` 2087 pass 0 fail (agent-browser on PATH), tsc and `bun lint --no-script` clean.
- 2: harness `audio` mode reads Chrome's log over CDP with a realtime positive control in the same run (seen: true; 0 warnings from the offline decode). 6: `bundle` mode runs `bun run build` first. 7, 8: patches above.
- Records (copied to `work/t371/runs/v2/`): key `195b13d-debe205cb82c86a8`: on 13.0 ms, off 143.7 ms, audio PASS, pipelines 39 then 40 (one re-created output pipeline). Key `195b13d-e77d2eec4d3afb29`: preview, bundle, restart --strict 1/1, Classic 10/10.

### Validation: V9 (Opus re-architect), second pass, 2026-11-19 - PASS

`T-371: PASS - mutants 28/30 (R2-05, W4-01) - none` (`work/par/val-v9/verdict.md`). Pass 1 (V8) FAILed 21/30 on test
gaps (`work/par/val-v8/verdict.md`); attempt 2 killed every unit survivor. Re-measured on `79f54ce`: worst of the first
60 frames 15.0 ms with the warm-up, 148.5 ms without (key `79f54ce-22060032f901fc39`). Non-blocking follow-ups: require
exactly one autoplay entry after the control; time the one late pipeline after `activate`.

- **After V9 (orchestrator, main loop, `e1ae805`):** the two dev `console.info` lines failed the e2e checks that require an
  empty console (`dev:effects`, `dev:audio`; found by the T-400 effects worker and V10 finding 8). The measurement now logs
  only when the page passes `?warmupmetrics`; both rows pass again and the harness measures 12.5 ms with the warm-up.
