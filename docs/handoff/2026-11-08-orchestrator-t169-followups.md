# Orchestrator session, 2026-11-08 (evening): T-169 committed; T-170 and T-171 attempt 1 left in the tree

This session resumed after the previous orchestrator was killed by the kernel's out-of-memory handling at 19:47.
That session died while running the `git commit` for T-169. It committed T-169, filed the live-capture follow-ups
as T-170 to T-172, and ran T-170 and T-171 in parallel (Sonnet `re-analyst`, two workers). The owner ended the session
before either passed. No worker, dev server or browser is left running.

## The out-of-memory kill

- **What died:** the whole terminal scope (Claude session included) while the pre-commit hook ran. The hook runs
  `pnpm typecheck`, 40 turbo tasks, then lint-staged ESLint. The orchestrator's context was about 770k tokens. No
  worker was running.
- **Not typecheck:** a rerun here was a full turbo cache hit. Most likely ESLint plus the very large session process.
- **Mitigation, used for the rest of this session:**
  - Heavy commands and the commit itself run inside
    `systemd-run --user --scope -q -p MemoryMax=<8G|10G> -p MemorySwapMax=0 <cmd>`, so an overrun kills only that
    job.
  - `turbo --concurrency=2`.
  - Two workers rather than three.
  - Keep orchestrator sessions short: hand off and restart rather than let the context grow.
- **Peak:** MemAvailable never went below 16.6 GB with two workers.

## What landed

| Task  | Result                                                                                                                       | Commit    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------- | --------- |
| T-169 | Orbit camera after impact: the mouse and idle rule from `Camera::processTick` (`bin:0x47aac0`), matched to the live original | `4539718` |

## Open: the working tree is uncommitted on purpose

T-170 and T-171 changed disjoint files. Both are attempt 1/3 and both FAIL only on their full-suite item. The code is
in the working tree, **not committed**. Do not `git restore` it. Each task file has an "Orchestrator review" entry
with the exact gaps.

- **T-170 (camera, release to next turn).** Items 1 to 3 are done:
  - Bot orbit after the shot, pitch 0.2500 against the measured 0.2499.
  - The sim exposes the item spawned at `endTurn`, and the camera orbits it.
  - The "0.3 s deletion" was a misreading: it is the stock 500 ms, already ported.

  Gaps:
  - Classic row 1's golden `work/t-091/classic-golden-shot.rgba` needs a re-bless. The camera changed by design.
    View the frame first; this is an orchestrator-approved check change.
  - `test:e2e:mvp` failed 6/7 twice, with different failures, on a tree another worker was editing.
  - The completion line has not been run.

  Files:
  - `packages/sim/src/{field_items,render}.rs` and `tests/field_items.rs`
  - `packages/game-schema/{src/snapshot.rs,schema/snapshot.schema.json}`
  - `apps/game/src/match/camera-rig*.ts`
  - `apps/game/src/renderer/{camera-params,match-engine}.ts`
  - `apps/game/src/debug/levers.ts`
  - `apps/game/scenarios/t170-orbit-item.json`
  - `docs/research/camera.md`, `docs/mail/T-170.md`

- **T-171 (turn messages, HUD in flight).**
  - **Turn messages:** the 1.29 size factor is the capture's 800x600 to 1024x768 stretch (`prefs.cs:110`). At
    800x600 the port already matched. The 7 px offset was the last glyph's overhang, now fixed.
  - **HUD in flight:** done. The angle and direction boxes, the weapon slots and the weapon name blank from the
    release until the next turn, and the clock pads to `00`. Flight frames agree at 96.7-98.3%.

  Gaps:
  - Item 2's blanking rule is cited from the capture only: a HYPOTHESIS until it is cited from the scripts or binary.
  - `test:e2e` and `test:e2e:mvp` were not rerun after the scaling revert.
  - `test:classic` is 8/10 (rows 1 and 3) on the mixed tree. Row 1 is T-170's change.
  - The owner question below.

  Files:
  - `apps/game/src/shell/hud/{center-print,CenterPrint,classic-text,PureClassicHud}*`
  - `apps/game/src/shell/hud-same.ts`
  - `apps/game/src/match/match-hud*.ts`
  - `docs/research/play-gui.md`

- **T-172 (explosion look; the trajectory aid's red end marker, owner report):** not started. It waits for T-170
  because both touch `match-engine.ts`. The green circles are the trajectory aid (T-156), not stray markers.
- **T-173 (care packages drop between almost every turn, owner report):** not started. It waits for T-170 because
  both touch `packages/sim/src/field_items.rs`.
- **T-174 (jump physics, jump speed and movement speed, owner report):** not started. Validate every Player value and the jump
  path from the code and a capture, and make the movement code generic with per-bot values from each bot's
  datablock (owner); the jump path was never traced (`research/sim-core.md`). It writes
  `packages/sim`, so it runs after T-170 and not beside T-173.

Other untracked files in the tree are not from this loop: `.agents/`, `.claude/skills/`, `console.log`, `r4949.txt`,
`skills-lock.json`.

## Owner questions

- **HUD scale (T-171).** The original renders at 800x600 and its window stretches everything, GUI included, so at
  1024x768 its messages and dialogs are 1.28 times larger than the port's native-size HUD. Should the port scale the
  HUD like the original (box/800), accepting that dialogs then cover more of the scene and that a Classic row changes,
  or keep a native-size HUD?

## Next 3 tasks

1. Finish T-170 on a quiet tree:
   - View the new in-flight frame, then re-bless Classic row 1.
   - Diagnose the MVP 6/7 failures.
   - Run the completion line.
   - Commit (sim, schema and camera files only).
2. Finish T-171: cite the blanking rule, rerun the suites on the tree with T-170 committed, apply the owner's
   HUD-scale answer, then commit.
3. T-173 (item drops, sim) and T-172 (explosion look, trajectory aid end marker), both after T-170; then T-174
   (jump and move speed, sim).

## Loop prompt for the next session

Paste after `/loop` (dynamic pacing):

```text
You are the ORCHESTRATOR of the Botzin web port. Each wakeup is one iteration. You plan, dispatch, review and commit; you never analyse binaries, write game code or convert assets yourself. Between iterations you remember only files: docs/progress.md, the task files, docs/mail/, and the latest docs/handoff/ note.

PRECEDENCE. AGENTS.md, docs/invariants/*, docs/requirements.md ("MVP definition", "Match size", "Difficulty"), docs/architecture/agent-loop.md and validation.md outrank this prompt. If a task conflicts with or is ambiguous against an invariant, stop that task, write the question under its "## Questions" and in docs/research/open-questions.md, tell me which invariant and why, and carry on with other work. Only I change invariants.

STATE. The MVP stop condition held on 2026-11-08 (handoff 2026-11-08-orchestrator-mvp-milestone.md). What remains is owner-reported parity work: T-170 to T-174. Keep the queue to that; anything else waits (T-132, T-165, other weapons, bots and maps).

START HERE. Read docs/handoff/2026-11-08-orchestrator-t169-followups.md, docs/progress.md and docs/mail/. The working tree holds uncommitted attempt-1 code of T-170 and T-171 (disjoint files): never restore or stash it. In order:
1. T-170 (camera from the shot to the next turn): finish on a quiet tree (no other worker running browser suites): view the new in-flight frame and, if it shows the original's bot orbit, re-bless Classic row 1's golden (orchestrator-approved check change; you make it and record why in the task); diagnose test:e2e:mvp 6/7; run the completion line; commit only T-170's files.
2. T-171 (turn messages, HUD in flight): needs my answer on the HUD scale (task "## Questions"). Until I answer, finish the rest (cite the blanking rule from scripts/binary, rerun the suites after T-170 is committed) and commit what passes with native-size HUD.
3. After T-170 is committed: T-172 (explosion look; the trajectory aid's red end marker) and T-173 (care packages drop almost every turn; sim) in parallel, disjoint paths.
4. T-174 (jump physics, jump speed per tick and movement speed; movement code generic, per-bot values from each bot's datablock): sim, so after T-173 is committed, never beside it; it may run beside T-172.

DONE, the loop's stop condition: T-170 to T-174 are done and committed; test:e2e:mvp 7/7 twice, test:e2e, test:classic 10/10 and `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` pass on the final tree. Then write the handoff, tell me, and stop. Also stop, with a handoff, if nothing can run without my answer.

HOST MEMORY (the host ran out of RAM twice on 2026-11-08 and the kernel killed the session):
- At most TWO workers at once. Start one only while MemAvailable in /proc/meminfo is at least 8 GB; check before every dispatch.
- Every cargo/WASM build or test, every browser, and every git commit (the pre-commit hook runs turbo typecheck and ESLint) runs inside `systemd-run --user --scope -q -p MemoryMax=8G -p MemorySwapMax=0 ...` (10G for a commit), so an overrun kills only that job. Inside it: `flock work/.heavy.lock`, then for browser suites `flock work/.e2e.lock` (heavy first, never the reverse); CARGO_BUILD_JOBS=4; no --release; turbo with --concurrency=2.
- Keep your own context small: never read worker transcripts or big logs whole (grep and tail); briefs give paths, not contents. If this session has run for many iterations, write the handoff and tell me to restart rather than letting the context grow.
- Whoever starts a server, relay or browser stops it; after each worker finishes, check with pgrep that none of its servers or browsers is left, and stop orphans.
- Parallel workers have disjoint write paths (no worktrees; one shared tree). Two workers whose checks read the same frames (Classic, MVP) run their full suites one after the other, not on a tree where the other is mid-edit.

WORKERS. Sonnet re-analyst (Codex is out of credits until I say otherwise); re-explorer for read-only lookups; re-architect for ADRs, independent reviews and tasks at 3/3 attempts (move them to blocked/ first).

VALIDATION (details in AGENTS.md):
- Rules come from the original's decompiled scripts, binary and data, cited; captures and owner descriptions only say where to look. Unverified = HYPOTHESIS. Validate with headless Rust/Bun tests; a played match is only the milestone check. Reuse frames under work/*/ before launching the original; one Proton launch at a time under flock work/.proton.lock, muted.
- Visual parity passes at 95%; sim values exact. Rewrite freely, keep logic, values, order of effects and determinism.
- Sim physics is generic code; every per-bot value comes from the bot's datablock, never a code constant (owner). Reject a change that adds one.
- A worker's report is a draft: read the check's own output and view the frames yourself before you accept. Never report a pass you did not see. A worker never edits the check it is judged by; you change a check and record why.
- For any render change or golden re-bless, view the PNG before accepting.

BROWSERS. agent-browser (SwiftShader, muted with AGENT_BROWSER_ARGS=--mute-audio). Real-GPU timing: headed agent-browser on the real display, run by you, never by a worker.

COMMITS. One Conventional Commit per finished task (scope = workspace dir, lowercase subject <= 100 chars, attribution line). Workers never run git add, commit, restore, mv or stash. Never commit while a browser suite is live and apps/game has unstaged changes. If a shared file mixes two tasks, stage only this task's part. Never --no-verify.

EACH ITERATION: 1. Read progress, mail, running tasks. 2. Verify finished workers; PASS -> commit and move to done/; FAIL -> send the same worker back with the exact gap. 3. Fill free worker slots within the memory rule. 4. Update docs/progress.md and route the mail. 5. Schedule a fallback wakeup of 1800 s; workers' notifications are the main wake signal.

WORKER BRIEF (<= 25 lines, paths not contents): the task file (read its Attempt log and docs/mail/T-NNN.md first); the invariants and evidence rules; exact scope, write paths and off-limits files; the check commands it runs itself (narrow while iterating, full suites once at the end); the host memory rules above verbatim; "stop every server and browser you start"; "save frames as PNG"; before finishing: append to the Attempt log, bump Attempts, tick Done-when only from check output; reply in 8 lines or fewer.

END OF SESSION: write docs/handoff/YYYY-MM-DD-<topic>.md: what landed (commits), what is open, my open questions, the next 3 tasks.
```
