# T-333: Allocation gate v2: per-frame classes, frame-counted settle, warm-up acceptance

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. `apps/game/e2e/allocation.ts` implements rule v2 of `work/t-314-gate/proposal.md` section 5, parts A to F: the
     per-site line (B/frame, samples, distinct frames, frame span, sizes, timeline bins, origin); the per-frame marker
     (`__allocFrameMark`, excluded from sites and subtracted from totals); the window validity check (a `[vite]`
     update or reload, a changed `performance.timeOrigin` or a HUD status other than `ready` at STOP makes the run
     `INVALID` with its own exit code and summary line, never PASS or FAIL; the exact Vite client strings cited from
     the installed source); the classes ONE-OFF / SINGLE / RECURRING with the verdict of part C (no floor); bounded
     acceptance (`maxFrames`, `trigger`) of part D; the settle of part E (window opens after 6 s AND 3000 drawn frames
     since READY; the real-clock window still contains a shot: `explosion-director.ts advance` and `debris.ts advance`
     sites present, the window lengthened if needed, never those sites accepted); the `warm-up` kind of part F with
     both checks (no sample in the window's second half, enforced by the gate; a recorded diagnostic run with a settle
     of at least 120 s where the site is absent, its record path in `reason`).
  2. Unit tests in `apps/game/e2e/allocation-profile.test.ts` cover each class, the marker split, `maxFrames`, the
     warm-up checks (both failing cases) and INVALID, beside T-214's existing cases (all still pass).
  3. A positive control: a planted per-frame allocation of 16 B in port code (dev-only `?leak=alloc` or a fixture,
     following the restart suite's `?leak` pattern) FAILs as RECURRING on both clocks; without it, the run on today's
     tree lists its sites as the classes the proposal predicts (section 2's counts, within sampling spread).
  4. Built vs dev server (owner question, 2026-11-16: "maybe use production/built server vs dev server? Does it make it
     slower"): measured and reported, not assumed. Run the gate once against the dev server and once against a built
     server with the debug handles (`build:debug` and a preview server, source maps on so sites still name port files
     and lines), same map and settle. Report: build time, server start, total run time, whether a match loads,
     whether site attribution holds, and how the site list differs (dev-only React `jsxDEV` and Vite wrappers should
     drop out). Recommend one; switch the gate to the built server only if attribution holds and the owner's
     question is answered in the Attempt log with the numbers. Both paths stay runnable.
  5. `docs/best-practices/threejs.md` ("The allocation gate") and `docs/architecture/tooling.md` describe v2;
     `docs/tasks/done/T-214-per-frame-allocation-investigation.md` is not edited (history); the T-314 children's
     oracle text is updated by the orchestrator, not here.
- **Attempts:** 1/3
- **Depends on:** T-214 (the gate), T-332 (no hot updates in the e2e server)

## Objective

The allocation gate fails exactly on allocation that repeats per frame or per tick in port code, including the tiny
sites that rounded to "0 KB/frame", and stops failing on one-offs and JIT warm-up, with numbers instead of rounded
figures.

## Owner decisions (2026-11-16)

- Settle (proposal part E): approved, counted in frames (6 s and 3000 drawn frames after READY).
- `warm-up` acceptance kind (part F): approved with both checks.
- Asked: run the gate on a built server instead of the dev server, and is it slower (oracle item 4).

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3 (record paths)
- [x] Oracle item 4 (numbers, recommendation)
- [x] Oracle item 5

## Notes / evidence

- Proposal and its statistics: `work/t-314-gate/proposal.md` (sections 2, 3, 5, 6, 7), scripts beside it
  (`stats.py`, `classify.py`). Ruling on "tier-up boxing" (section 6): a flat rate is real per-frame allocation and
  is removed, never accepted as warm-up.
- Write paths: `apps/game/e2e/allocation.ts`, `allocation-profile.ts`, `allocation-profile.test.ts`,
  `allocation-sites.ts` (schema only: add `maxFrames`, `trigger`, `kind`; no new accepted entries), `apps/game/e2e/run.ts`
  only for the allocation mode's server choice, the dev-only leak switch for the control (one small hook; name the
  file in the Attempt log before writing it), `docs/best-practices/threejs.md`, `docs/architecture/tooling.md`,
  `work/t-333/`, this file, `docs/mail/T-333.md`.

## Questions

## Attempt log

### 2026-11-16 attempt 1 (re-analyst): rule v2 in place, control and measurement done

Files written: `apps/game/e2e/allocation.ts`, `allocation-profile.ts`, `allocation-profile.test.ts`, `allocation-sites.ts` (schema:
`kind`, `maxFrames`, `trigger`; no accepted entries), `run.ts` (allocation mode only: `--server debug`, INVALID summary line
and exit code 3), the leak switch in `apps/game/src/debug/planted-leak.ts` (`plantFrameAllocation`) plus a 5-line hook in
`apps/game/src/renderer/match-engine.ts` (`?leak=alloc`, inside the existing `?leak` import behind `DEBUG_BUILD`; that file
holds the T-327 to T-331 children's uncommitted edits, which I left alone), docs (`threejs.md`, `tooling.md`, `glossary.md`,
`research/allocation-gate-built-vs-dev.md` and its index line).

- **Item 1.** A to F implemented. Vite strings read from the installed client
  (`vite@8.3.5 .../dist/client/client.mjs`: `hot updated:` :664, `css hot updated:` :1075, `invalidate` :532, `server
connection lost` :1090, `[hmr] ... Reloading page` in `importUpdatedModule`); a page reload prints no `[vite]` line, so
  `performance.timeOrigin` covers it. The marker counts only samples of 4096 B or more (its 16 B array header is sampled
  too: the first run showed 2398 marks for 2336 frames, now marks equal frames). Settle on the real run: about 12.6 s and
  3001 frames. Coverage check lengthens the real-clock window up to twice. INVALID was exercised by unit tests only, not
  live (no hot update to provoke without editing files). The shot witness was first the two `advance` sites;
  see the correction entry below (HUD counter).
- **Item 2.** `bun test e2e/allocation-profile.test.ts` from `apps/game`: 16 pass (T-214's 6 plus classes, marker split,
  maxFrames, both warm-up failures, INVALID). ESLint and Prettier clean on the touched files; `tsc --noEmit` clean.
- **Item 3.** Planted control (`--plant`, `?leak=alloc`, a `{ a }` object per `onBeforeRender`; sample size 528, 14 to 17
  B/frame measured): FAIL RECURRING on both clocks, record `work/runs/0b22109-7202623de8ad4de4/t333-final-plant.result`
  (`PASS`, exit 0: the control check passes when the plant fails). Today's tree, gate run
  `work/runs/0b22109-251890f2dcb11426/t333-final-gate.result` (FAIL by design, exit 1): real clock 236 RECURRING, 52 SINGLE, 17
  ONE-OFF, plus 8 engine entries; manual 34 RECURRING plus 4 engine. An earlier run (`.../0b22109-a0c1852322f388d9/t333-gate-dev`):
  224, 41, 20 and 37. The proposal's real-clock counts (311 sites: 183 RECURRING and 26 SINGLE among the print-0.0 ones,
  plus larger ones) agree within sampling spread; manual dropped from 78 to 34 to 41 sites because the longer settle removed
  warm-up. `explosion-director.ts advance` and `debris.ts advance` are present.
- **Item 4.** `docs/research/allocation-gate-built-vs-dev.md`. Dev: server start 1.0 s, run 53 s, match loads, sites name
  port files. Built debug bundle: build 0.8 s, start about 0 s, run 152 s, no match (`?match` is behind `import.meta.env.DEV`,
  `Game.tsx:83,115`, INV-ORIGINALS-002), 0 port sites (heap profiles name `/_astro/*.js`, no source maps in the build), and the
  coverage check turns its empty site list into a FAIL, not a PASS. Answer to the owner: the built server is not slower to
  start, it cannot run the gate on a match and loses attribution without a source-map step. Recommendation: keep dev as
  default; `--server debug` stays runnable. Record `work/runs/0b22109-f465479480f6f4dc/t333-gate-built.result`.
- **Item 5.** `threejs.md` and `tooling.md` describe v2; T-214's file not edited.
- Not done: no site accepted or removed; the T-314 children's oracle text is the orchestrator's. Doc and task edits after the
  final runs changed the run key (docs only): the validator reruns through run-record.

### 2026-11-16 attempt 1, correction (orchestrator's message, no bump): shot witness from the HUD

- The real-clock shot check no longer reads allocation sites. Finding (live probe on the dev server, `work/t-333/`): a default
  `?match` fires no shot (turns 2 to 5 ended on `clockWarning` and the clock; the `advance` sites exist because per-frame
  loops allocate, shot or not), and a `MutationObserver` on `hud-last-event` went stale (React remounts the node), so the
  witness polls the element every 25 ms. `start(shoot)` in `allocation.ts` counts rising edges of the HUD's `lastEvent` into
  `shotFired`, `explosion`, `damaged`, `killed`, `destroyed` (`frame-reader.ts:408-469`; shown by `PureHud.tsx:184-187`), and on
  the real clock presses the trigger every 2 s the way the player does (`keydown`/`keyup` `Digit1`, `mousedown` button 0,
  `mouseup` 600 ms later, the pattern of `e2e/difficulty.ts:85`); in the probe that gave `weaponEquipped`, `shotFired`,
  `damaged` in turn 6. No shot: lengthen by 10 s up to twice, then `INVALID`. The manual clock has no ticks and is not
  driven or checked. `SHOT_SITES` and `missingShotSites` are gone. The harness's input runs the port's own control
  handlers, so their allocation, if any, is now in the real-clock window (it is the player's path).
- `match-engine.ts` hunk, the only one I own (one line, inside the existing `?leak` import in `createMatchEngine`, now line 804):
  `      module.plantFrameAllocation(scene, page.href);` directly after `      planted = module.plantLeak;`. The `leak=alloc` test
  is inside `plantFrameAllocation` (`apps/game/src/debug/planted-leak.ts`), so nothing else touches that file.

- Final records of the correction (both valid, no INVALID, manual clock reached; taken before this line was added, so the key moved by this
  docs edit): plant `work/runs/0b22109-b6b0d2df52ba7827/t333-v3-plant.result` (PASS: FAIL as RECURRING on both clocks), gate
  `work/runs/0b22109-dc5d3354e7ecdda6/t333-v3-gate.result` (FAIL by design; real clock 2 shots in the 10 s window, 463 port sites now
  because the harness's input path and the shot's effects run in the window). They supersede the item 3 records above.

### Validation (2026-11-16, Opus re-architect) - FAIL

- **Citations.** Vite client `vite@8.3.5/dist/client/client.mjs`: `:532` `invalidate`, `:664` `hot updated:` (logged
  through the HMR logger as `console.debug("[vite]", ...)`, two args that the CDP capture joins with a space), `:1075`
  `[vite] css hot updated:`, `:1090` `[vite] server connection lost`, `:1032` `[hmr] ... Reloading page`. All match
  `VITE_UPDATE_LINE`. `Game.tsx:115` (`import.meta.env.DEV && params.has('match')`) confirms a build loads no match.
  Proposal section 5 read against `allocation-profile.ts` `classOf`, `noteOf`, `verdictOf`.
- **Oracle.** Plant `work/runs/0b22109-b6b0d2df52ba7827/t333-v3-plant.result` (`PASS game e2e`, exit 0): `planted-leak.ts:30
plantedFrameAllocation`, RECURRING, 65 samples in 65 frames (real clock) and 80 in 80 (manual clock), sizes 528,
  2346/2346 and 2152/2152 frames marked, real GPU. Gate `work/runs/0b22109-dc5d3354e7ecdda6/t333-v3-gate.result` (`FAIL game e2e`,
  exit 1, by design): valid window, `"shots":2`, settle 12.8 s and 3016 frames, 410 FAIL lines and 53 ok lines (45
  ONE-OFF, 8 engine), the `explosion-director.ts` and `debris.ts` `advance` sites present. Both keys moved only through
  docs and other workers' edits; used as they are. `bun test e2e/allocation-profile.test.ts`: 16 pass. Re-run for Q4:
  `work/runs/0b22109-6b4538b0b51004f5/t333-val-levers.result`. Its production-bundle grep (which lists
  `botzin-planted-leak`) is `ok`, 7 files, 0 hits. Its two `list() and toJSON()` FAILs are lever-list contents (radar,
  tone and other levers from other workers' uncommitted edits), not T-333's.
- **Frames.** None (no frame oracle).
- **(1) Classes and verdict.** These match part C: SINGLE is n = 1; ONE-OFF is n >= 2 in one frame and never fails;
  RECURRING is 2 or more frames. There is no floor, and DECAYING/LATE are notes only (also printed on SINGLE, which is
  harmless). Part D: a steady entry without `maxFrames` and `trigger` fails, and so does one with frames > `maxFrames`.
  Part F: the gate fails a sample in the second half; the 120 s run is checked only as a `work/` path in `reason`,
  which is what the oracle asks. Part B: the marker counts samples >= 4096 B only (marks equal frames in both records),
  and the totals subtract it. The engine split is unchanged. No widening found. One note, not a gap today: a profile with
  no `samples` makes every accepted entry pass without its `maxFrames` check (`site.samples === 0`). Once entries exist,
  guard it, for example INVALID when marked frames are far below drawn frames.
- **(2) Shot witness.** It is fair: a local match where the player presses the trigger is the steady state the owner
  means, and a shot is needed for coverage. A default `?match` fires none (the worker's probe), so without a shot the
  effects run with no live explosion or debris. The harness's input does bring in input-handler sites, as asked:
  `controls.ts:242 onKey` (RECURRING, 2 frames) and `controls.ts:261 onButton` (SINGLE). They are per press, not per
  frame. They need `maxFrames` acceptances bounded by the presses in the window (10 s / `FIRE_EVERY_MS` + 1, trigger
  `allocation.ts` `FIRE_EVERY_MS`), which is a T-314 child's job. `?script=fire` (`Game.tsx:131`) would replace that
  with the scripted test path (`scripted-inputs.ts`), not the player's; keep the DOM presses.
- **(3) INVALID.** Unit tests are not enough, and the code shows why. A reload mid-window, the case
  `performance.timeOrigin` is there for, never reaches `invalidReasons`: on the new document `STOP` runs
  `window.__alloc.stop = true` with `__alloc` undefined, throws a TypeError, and `browser.evaluate` throws (`browser.ts:188`),
  so `measure` throws and the run ends as a FAIL, not `INVALID` with exit 3. Oracle item 1 says never PASS or FAIL.
- **(4) Leak switch.** It is reached only through `match-engine.ts` (dev only, `Game.tsx:115`), inside the existing
  `DEBUG_BUILD && ?leak` dynamic import, in the module the production grep already lists. `dist/` and `dist-debug/`
  hold none of its strings, so INV-LEVERS-001 holds. The `match-engine.ts:804` line is only that call.
- **(5) Built vs dev.** The answer stands: the build is not slower (0.8 s build, about 0 s start); it cannot run the
  gate on a match (`?match` is dev only) and has no source maps, so it gets 0 port sites. Keep dev. One stale line: the
  research note says the built run is rejected "through the coverage check" (the `advance` sites), which the
  correction removed; with the HUD witness such a run ends INVALID (no shot). Update that sentence.
- **Diff.** No invariant breach. `allocation-sites.ts` is schema only, with no accepted entries.
- **Verdict.** FAIL, narrow. To close: (a) make a reload or navigation mid-window end INVALID (exit 3, the summary
  line): `STOP` returns a reload marker when `window.__alloc` is undefined, or `measure` turns that failure into an
  invalid reason; prove it once live (for example a test-only flag that reloads the page mid-window), with a record;
  (b) fix the stale sentence in `docs/research/allocation-gate-built-vs-dev.md`. Parts A to F and items 2 to 5
  otherwise PASS. I agree with parts A to D as implemented.

### 2026-11-16 attempt 1, correction 2 (validation gaps a and b, no bump)

- (a) `allocation.ts`: `STOP` returns `{ lost: true }` when the page has no `window.__alloc`, the settle poll reads `__allocSettle?.frames`,
  and any failure after READY is checked against `performance.timeOrigin` (`StateLost`, `spoiled()`): a reload anywhere in the settle or
  window ends `INVALID` (reason `page reloaded`, `the harness state is gone`), never a thrown FAIL. Live proof, harness flag
  `--reload-mid-window` (reloads halfway through the window): `work/runs/0b22109-5b7a5d78e6f6c60f/t333-v4-reload.result`, summary
  `allocation summary: INVALID`, `exit: 3` (the shell `$?` of the pnpm wrapper in `work/t-333/v4-reload.out` shows 1: pnpm collapses codes; the record's
  `exit: 3` is the process's).
- (b) The built server re-checked with the final code: `work/runs/0b22109-5b7a5d78e6f6c60f/t333-v4-built.result`, `INVALID` (no shot in the 30 s
  window), exit 3. `docs/research/allocation-gate-built-vs-dev.md` says so.
- Gate `work/runs/0b22109-a3cba944c61ba813/t333-v4-gate.result` (FAIL by design, 2 shots, both clocks reached) and plant
  `work/runs/0b22109-ed44ca505a799811/t333-v4-plant.result` (PASS: RECURRING on both clocks). The four runs ran one after another
  (`work/t-333/run-v4.sh`). Docs written after them moved the key (docs only). The `controls.ts onKey/onButton` sites in the real-clock window
  come from the harness's presses, per press; the children accept them with `maxFrames`.

### Validation (2026-11-16, Opus re-architect, re-check) - PASS

- **Citations.** As in the previous entry; nothing new is cited.
- **Oracle.** Reload proof `work/runs/0b22109-5b7a5d78e6f6c60f/t333-v4-reload.result`: summary `allocation summary: INVALID
(real-clock: page reloaded (timeOrigin ... to ...); the harness state is gone from the page ...)`, record `exit: 3`
  (the command is `bun run ...`, no pnpm wrapper, so run-record saw the harness's own 3), real GPU. Built
  `.../t333-v4-built.result`: INVALID, no shot in the 30 s window, exit 3. Gate
  `work/runs/0b22109-a3cba944c61ba813/t333-v4-gate.result`: `FAIL game e2e`, exit 1 by design, `"shots":2`, both clocks
  measured. Plant `work/runs/0b22109-ed44ca505a799811/t333-v4-plant.result`: `PASS game e2e`, exit 0. The source mtimes
  (latest `allocation.ts` 17:15:34 local = 22:15:34Z) predate every run; only docs changed after. `bun test
e2e/allocation-profile.test.ts` 16 pass; ESLint and Prettier clean.
- **Frames.** None (no frame oracle).
- **Diff.** Gap (a) is closed: `STOP` returns a lost-state marker when `window.__alloc` is undefined (`allocation.ts:133`),
  and the settle throws `StateLost` (`:336`), so a reload in the settle or the window ends INVALID, not FAIL. Gap (b) is
  closed: the research note's line 30 now says the gate ends a built run INVALID (no shot). `--reload-mid-window` is
  read only from the harness's own argv (`allocation.ts:81`); no suite in `run.ts` passes it, and no app code sees it.
- **Exit 3 for callers.** run-record stores it (`exit: 3`) with the INVALID summary, so a reader never sees a FAIL.
  `pnpm ... exec` wrappers collapse it to 1, but the summary line stays `INVALID`. Three follow-ups for the orchestrator,
  outside T-333's write paths and not gaps here:
  1. run-record's `validity` (`tooling/run-record/src/record.rs:157-181`) has no rule for INVALID, so an exit-3 record
     is reused (`USED`) on the same key instead of run again. It needs a rule like `TimingFail` for exit 3 or an
     `INVALID` summary.
  2. run-record uses exit 3 for its own LOCK TIMEOUT too. Both mean "no result", but only the output tells them apart.
  3. An INVALID run still prints a per-check line `FAIL [allocation] ... window is valid`, which a `^FAIL` Monitor
     would catch.
- **Verdict.** PASS for oracle items 1 to 5 (rule v2 parts A to D agreed, E and F owner-approved).
