# T-376: Match code into `scenes/match/` (sim, net, camera rig, HUD wiring) and the match scene spec

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `tsc` and ESLint clean over `apps/game`; `bun test apps/game/src/scenes/match` PASS with the same test count as before the move (record both counts); `bun run e2e/run.ts --only dev:match` PASS; doc-links PASS.
- **Attempts:** 2/3
- **Depends on:** T-368 (done); nothing new (T-369 may be open: no file it writes moves here)
- **Parent:** T-370

## Objective

the match's non-renderer files sit where file-layout.md puts them; imports rewritten; nothing else.

## Done when

- [x] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [x] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [x] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [x] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370a"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the match's non-renderer files sit where file-layout.md puts them; imports rewritten; nothing else.
- **Moves** (with tests):
  - `match/{sim-wasm,fixed-loop,frame-reader,match-driver,input-block,input-source,tick-inputs,shape-blob,match-setup,scripted-inputs,scripted-aim}.ts`
    and `sim-wasm-cast.test.ts`, `sim-wasm-lightning.test.ts`, `trajectory-flight.test.ts`, `scripted-aim-flight.test.ts`
    → `scenes/match/sim/`.
  - `match/{net-driver,net-link,room,chat-net}.ts`, `net/select-transport.ts` (+ `endpoints.test.ts`) →
    `scenes/match/net/`.
  - `match/camera-rig.ts` → `scenes/match/camera-rig.ts`.
  - `match/{hud-wiring,hud-feeds,match-hud,match-hud-feed,kill-lines,controls}.ts` → `scenes/match/`.
  - `audio/{audio-table,ambient-table}.ts` → `scenes/match/data/`.
- **Stays:** `match/{bot-count,difficulty,items,scenario,scenario-load}.ts` (the shell imports them; T-378),
  `match/interpolation.ts` (audio and effects kits import it; placed in T-386/l), `renderer/image-animation.ts`
  (`render-kit/animation/` imports `renderer/bot-animator.ts`, which imports it: moving it into `scenes/` now would make
  the kit reach a scene; T-383). `effects/singlecannon-effects.ts` imports `camera-rig.ts` for the `RayCast` type: move
  that type to `render-kit/` (it is a kit contract) in this child, or leave a type-only import until T-386.
- **Spec:** write the match scene spec skeleton (Q1: where) with a `Covers` for `scenes/match/`; update `shell.md`
  Covers (`match/sim-wasm.ts` path).
- **Depends on:** nothing new (T-369 may be open: no file it writes moves here).
- **Oracle:** `tsc` and ESLint clean over `apps/game`; `bun test apps/game/src/scenes/match` PASS with the same test
  count as before the move (record both counts); `bun run e2e/run.ts --only dev:match` PASS; doc-links PASS.
- **Allocation sites:** none.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

### Preparation: 2026-11-17, orchestrator

- Move step ready, not run (T-366's uncommitted edits sit in `frame-reader.ts` and `input-block.ts`; run after T-366
  commits): `python3 work/t-360/t368-move.py scene-match` (dry run: 51 moves, 43 files rewritten). It follows the plan's
  list and Q14's default (`match/match-driver.ts` becomes `scenes/match/sim/tick-driver.ts`).
- To check after the run: `effects/singlecannon-effects.ts` imports `camera-rig.ts` for `RayCast` (move the type to
  `render-kit/` or keep a type-only import until T-386); `audio/match-audio.ts` imports `audio-table.ts`, now under
  `scenes/match/data/` (an import-zone question for T-387); path keys in `e2e/allocation-sites.ts` (D4); `shell.md`
  Covers (`match/sim-wasm.ts`); the match scene spec skeleton `docs/specs/game/scenes/match.md` (Q1).

### Attempt 1: 2026-11-17, main loop

- **Moves:** `work/t-360/t368-move.py scene-match`: 51 files (the plan's list; `match/match-driver.ts` became
  `scenes/match/sim/tick-driver.ts`, Q14 default) into `scenes/match/{,sim/,net/,data/}`, 43 files' imports rewritten;
  `src/net/` removed (empty). The script's relative paths to `packages/sim/dist/*.wasm` and `work/scripts/` gained the
  two levels the move added (checked file by file against HEAD).
- **Tests changed (named):**
  - `scenes/match/net/endpoints.test.ts`: its scan roots were relative to the old folder (`'../'` meant `src/`); they
    now reach `src/` and the two packages from the new folder, with the trailing slashes the script had dropped.
  - `scenes/match/sim/scripted-aim.test.ts` "production exclusion": the root and the expected importer list follow
    the move (`scenes/match/sim/scripted-inputs.ts`, sorted after `renderer/match-engine.ts`); the rule is unchanged.
  - The F2 player-list toggle test moved from `shell/hud/player-list.test.ts` into `scenes/match/controls.test.ts`
    (it pins `createControls`; the shell may not import scenes, import zone).
- **Kept for later children (plan):** `effects/singlecannon-effects.ts` keeps a type-only import of `RayCast` from
  `scenes/match/camera-rig.ts` (T-386); `audio/*` import the tables now in `scenes/match/data/` (T-387 places them).
- **Docs:** the match scene spec `docs/specs/game/scenes/match.md` (Q1 default) with `Covers` for `scenes/match/`,
  indexed in `docs/specs/game/index.md`; living docs follow the paths (glossary, 10 research pages, `shell.md`
  Covers); historical records (ADRs, mail, task logs) keep theirs.
- **Checks:** `tsc` clean; ESLint clean on the 66 moved and rewritten files; the moved tests: 165 before
  (`work/runs/*/t376-before.result`), 166 after (165 plus the F2 test; `t376-after.result`); doc-links PASS (48 Covers).

### Validation 1: 2026-11-17, re-architect (black box): FAIL

- PASS: the 51 moves match the plan exactly (`work/t376-validate/moves.txt`; `match/match-driver.ts` →
  `scenes/match/sim/tick-driver.ts`); inside the moved files only import specifiers, relative paths and import order
  changed, plus the three named test edits, which keep their rules (`work/t376-validate/diffs.txt`: endpoints scan roots
  still reach `src/` and the two packages; the production-exclusion importer list follows the move; the F2 test moved
  verbatim); `tsc --noEmit -p .` exit 0 (`work/t376-validate/tsc.log`); ESLint on the 51 moved and 15 modified files
  exit 0 (`work/t376-validate/eslint.log`); `bun test src/scenes/match` 166 pass, 0 fail
  (`work/runs/06c2527-fdb9d8d15a3749a2/t376-validate-tests.result`; before 165, `t376-before.result`);
  `e2e/run.ts --only dev:match` PASS on `[real] nvidia/ampere`
  (`work/runs/06c2527-fdb9d8d15a3749a2/t376-validate-dev-match.result`, rerun on the current tree); doc-links
  `PASS doc-links check: 3422 citations in 748 files, 48 Covers entries, 0 broken`
  (`work/t376-validate/doc-links.log`); `scenes/match.md` has its `Covers`, `shell.md` Covers follows `sim-wasm.ts`;
  `e2e/allocation-sites.ts` holds no moved path (D4 needs nothing).
- FAIL 1: `apps/game/e2e/allocation-profile.test.ts:47` and `:59` now fail. The edit changed the input path to
  `src/scenes/match/match-hud.ts` but kept the expectation `game/match`; `moduleOf` (`e2e/allocation-profile.ts:124-139`)
  groups by the first folder under `src/`, so it returns `game/scenes`. The HEAD version of the test passes both
  assertions against the same code (`work/t376-validate/allocation-profile-head-test.log`: only the `:161`
  `game/render-kit` failure, which predates this task); the current file fails 3
  (`work/t376-validate/allocation-profile-test.log`). Either the expectation follows the move (`game/scenes`) or
  `moduleOf` learns `scenes/<name>`, decided with the allocation gate's module keys in mind.
- FAIL 2: living docs and code comments still name the old paths, 32 lines in 25 files
  (`work/t376-validate/stale-paths.txt`). Among them the governing spec `docs/specs/game/shell.md:190,196,309,320,323`
  (`match/fixed-loop.ts`, `match/input-source.ts`, `match/room.ts`, `match/net-link.ts`, `match/net-driver.ts`),
  `docs/research/play-gui.md:343,500,503`, `docs/research/second-map.md:43`, the engine specs (`camera-rigs.md:38`,
  `picking.md:37`, `render-kit.md:60`, `engine-and-scene.md:95,102`), `.agents/skills/botzin-architecture/SKILL.md:45`,
  `apps/game/src/renderer/trajectory-aid.ts:44`, `renderer/match-engine.ts:846`, and Rust docs citing full paths that
  no longer exist (`packages/sim/src/ffi.rs:1`, `packages/sim/src/frame.rs:6`, `tooling/sim-derive/src/{docs.rs:152,record.rs:26}`,
  eight `packages/sim/tests/*.rs` `match-setup.ts` lines). The move script rewrote only `src/<old path>` forms inside
  `apps/game`, so bare `match/x.ts` forms and files outside the app were missed.
- Open: the moved files gain no `// spec:` line yet (Done-when item 3; the folder entry in `scenes/match.md` Covers
  carries them, and a move-only diff keeps them out); `scenes/match.md` "Layout" omits `match-setup`, `input-source`,
  `scripted-*` and `shape-blob` from the `sim/` row.

### Attempt 2: 2026-11-17, main loop (Validation 1's two FAILs)

- **FAIL 1 fixed; gate change named:** `e2e/allocation-profile.ts` `moduleOf` groups a scene's files as
  `game/scenes/<name>` (any file under `scenes/<name>/`, `sim/` and `net/` included), so each scene's allocation sites
  stay apart as more scenes arrive; other folders keep `game/<dir>`. `allocation-profile.test.ts` expects
  `game/scenes/match` and adds the cases (`scenes/match/sim/…`, `scenes/registry.ts` → `game/scenes`, the
  `apps/game/src/…` form). Its older `game/renderer` expectation at the end was T-368's leftover (the lighting file
  moved into `render-kit/stack/`): it now expects `game/render-kit`. 17 pass (`work/runs/*/t376-alloc-profile.result`);
  no other code keys on `game/match`.
- **FAIL 2 fixed:** `work/t-360/t376-stale-paths.py` rewrote both forms (`apps/game/src/match/<f>.ts` and bare
  `match/<f>.ts`, moved files only) in specs (shell.md, camera-rigs, picking, render-kit, engine-and-scene), research
  (play-gui, second-map), the architecture skill, two code comments and the Rust docs (`packages/sim/src/{ffi,frame}.rs`,
  eight `packages/sim/tests/*.rs`, `tooling/sim-derive/src/{docs,record}.rs`). file-layout.md's moves table keeps its
  source column (it records the move); its tree note says the move is done. `docs/modern-rendering/` is another
  session's uncommitted work and keeps its text (two old paths there). A recheck finds no other stale form.
- **Open item done:** `scenes/match.md` "Layout" lists every `sim/` module.
- Checks: `cargo check -p botzin-sim -p botzin-sim-derive` clean; doc-links PASS (48 Covers); Prettier on the docs.

### Validation 2 (closing): 2026-11-18, re-architect (black box): PASS

- **Citations.** `pnpm --filter @botzin/doc-links start check` (main tree, read-only):
  `PASS doc-links check: 3423 citations in 748 files, 48 Covers entries, 0 broken` (`work/t376-close/doc-links.log`).
  `scenes/match.md` `## Covers` lists `apps/game/src/scenes/match/` (`refs …/hud-wiring.ts` resolves to it); "Layout"
  now names every `sim/` module (Open item closed).
- **Oracle.** Run in a clean worktree of HEAD afb148b (`git status` empty; records copied to `work/t376-close/`):
  `t376-close-tsc` (`npx tsc --noEmit -p .`) exit 0; `t376-close-eslint` (`npx eslint .` over `apps/game`) exit 0;
  `t376-close-tests` `166 pass`, 0 fail (165 before + the moved F2 test, as Attempt 1 recorded);
  `t376-close-alloc` `17 pass` (key `afb148b-97ee5c7d1f2375d4`); `t376-close-dev-match` `PASS game e2e` on
  `ADAPTER [real] … nvidia/ampere` (key `afb148b-43b4b16f1ec84533`). All valid for HEAD.
- **FAIL 1 closed.** `moduleOf` (`e2e/allocation-profile.ts:123-143`) keys `src/scenes/<name>/…` as
  `game/scenes/<name>`, other folders unchanged; the test pins the scene, nested `sim/`, `scenes/registry.ts` and
  `apps/game/src/…` forms. The `game/renderer` → `game/render-kit` expectation fixes T-368's pre-existing failure; no
  other e2e code keys on `game/match`.
- **FAIL 2 closed.** Recheck of HEAD (`work/t376-close/stale-recheck.txt`, both `src/match/<moved>.ts` and bare
  `match/<moved>.ts` forms, ADRs, mail, tasks, handoffs and `docs/modern-rendering/` excluded): only file-layout.md's
  moves-table source column remains (by design). Every line of `work/t376-validate/stale-paths.txt` outside the
  exemptions now names the new path.
- **Frames.** None compared (dev:match is a pass/fail page check).
- **Diff.** None against invariants. Notes, not gaps: file-layout.md's tree still says `sim/ … (today match/)`
  (line 86), now out of date; Done-when item 3's `// spec:` lines are carried by the folder `Covers` entry, as
  Validation 1 reasoned for a move-only diff, so the orchestrator may tick it or reword it.
- **Verdict.** PASS.
