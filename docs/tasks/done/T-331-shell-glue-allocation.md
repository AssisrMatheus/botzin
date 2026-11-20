# T-331: No per-frame allocation in the React HUD, match glue, audio and codec (T-314 child)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. T-214's per-site gate (`bun run e2e/run.ts --mode allocation` from `apps/game`, through `tooling/run-record`, real
     GPU) lists no unaccepted site whose port frame is in this task's write paths, on both clocks, in 2 runs on one key
     (real-clock sampling varies between runs: T-214 validation, 24 of about 310 sites).
  2. A site kept on purpose is listed under "Accepted sites (proposed)" below with a cited reason (allocated once per
     turn, or only on a change), never to get green; the orchestrator moves validated entries into
     `apps/game/e2e/allocation-sites.ts`. The gate's output for this task's files is read with those entries set aside.
  3. The module's own unit and parity tests, Classic 10/10 with no re-bless, MVP 7/7 and the restart suite (pools back
     to baseline, planted control still FAILs) pass. Logic, values and drawn frames unchanged.
- **Attempts:** 2/3 (second budget from 2026-11-17; the first 3/3 is in the log)
- **Depends on:** T-214 (the gate and the site list)
- **Parent:** T-400 (owner, 2026-11-18: the app-wide allocation tasks are one optimization task of their own, outside T-360; [T-400](T-400-zero-per-frame-allocation.md))

## Objective

The React HUD, match glue, audio and codec allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

- **Superseded in part by T-413 (2026-11-19).** The Classic HUD whose per-tick text this task made allocation-free (the
  turn clock's `createClockText`, the bitmap chat, the player list, the tray) is replaced by `@botzin/ui` elements fed by
  HUD events (ADR 0040, [`../../specs/ui/hud.md`](../../specs/ui/hud.md)); no HUD element reads a per-tick value now.
  The debug panel's live text and the match feed's scratch (`match-hud-feed.ts`) remain as this task left them; T-415
  closes what this note makes obsolete.

- Write paths (this task only; other T-314 children hold the rest of `apps/game/src`):
  - `apps/game/src/shell/`
  - `apps/game/src/match/ (except interpolation.ts)`
  - `apps/game/src/audio/`
  - `packages/codec/src/`
  - Tests beside those files, `work/t-331/`, this file, `docs/mail/T-331.md`.
- Not writable: `apps/game/e2e/` (the gate is the oracle), any other child's paths.
- Site list: every entry in `work/t-214/*-clock-*.sites.json` (and the T-214 task's "Port-code sites" table) whose
  `frame` file is in the write paths; per-file totals in `work/t-214/by-file.txt`. PureHud.tsx 2.5 KB/frame (React re-renders of the debug and match panels, real clock only), msgpack.ts 0.4, Hud.tsx 0.3, and many small sites in frame-reader.ts, use-game-state.ts, tick-inputs.ts, match-hud.ts, PlayerList.tsx, Chat.tsx. INV-STRUCTURE-005: fixing allocation in existing shell and bridge code is allowed; if a fix would rewrite game-message encoding logic, stop and ask.
- How to fix: `docs/best-practices/threejs.md` "Memory leaks and object pools" and "Draw calls, instancing and
  animation": reuse scratch objects; pools with an owner and a cleanup path; no closures, arrays or strings created in
  render or tick paths; GPU paths over per-frame CPU loops. A rewrite keeps its source citations and passes the parity
  tests of the code it replaces.

- Owner (2026-11-16): if needed, part of the React UI may move to a three.js element drawn on the canvas, where it
  re-renders every frame or on change. Order: first make React render only on change (memo, stable props, no per-frame
  state); move an element to three.js only where it must update per frame or React cannot update it without
  allocating. A moved element keeps its look (Classic frames unchanged, the HUD's cited layout and fonts), its levers,
  and `docs/best-practices/threejs.md` (instancing, no per-frame allocation, owner and cleanup path); say in the
  Attempt log which elements moved and why.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** H1 `hud-same.ts` re-renders the Classic HUD on power/pitch/yaw tenths (~470 B/frame), H2 `Chat.tsx` not memoised (~90 B), H3 dev panel (~180 B), H4 `CenterPrint` (~31 B), S one-sample texts.

- **Parked (owner, 2026-11-19, session 9):** "Park the HUD task for now, there will be another HUD update after the entire
  architecture refactor is finished." The React HUD's remaining allocation sites (a React commit on each shot-driven value
  change; `work/t400/proposal-shell.md`) wait for that HUD update. Session 9's partial work (charge bar written live,
  `classicWithoutChargeSame`, `keepWhileSame`, `Chat` memo; shell sites 76 to 68 on `c847aaa-96c0810d723c8dc5`) is kept
  unmerged as `work/t400/shell/t400-shell.patch` plus `work/t400/shell/new/`, with its records in `work/t400/shell/runs/`.

## Accepted sites (proposed)

Rule v2 `steady` entries (attempt 6, 2026-11-17; the earlier proposals are replaced). `maxFrames` is the most distinct frames a site was
sampled in over the gate runs of this tree (`work/t-331/j1.out`, `j2.out`, `k1.out`, `k2.out`) rounded up to the changes the code bounds in a
10 s window: the harness fires every 2 s (5 shots), a shot changes the phase, turn, active client, weapon timer and prints.

| Site (file: function)                                                                                                                                                                                                                                                                                                                            | maxFrames | Trigger (code)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell/hud/PureClassicHud.tsx` `PureClassicHud` (`:57`), `text` (`:64`), `:326`; `shell/hud/ClassicHud.tsx:33,46`; `shell/hud/gui-text.tsx` `GuiTextView` (`:50`), `:59`, `:86`, `useGuiFont` (`:27`); `shell/hud/classic-layout.ts` `relativeRect`, `frameStyle`, `classicBox`; `shell/hud/classic-text.ts` `windSpeedText`, `directionDegrees` | 16        | React renders only when `hud-same.ts classicSame` is false: a change of the score, `botControlled(phase)`, turn client, pitch or yaw in tenths of a degree, power, wind, weapon, the mounted-name timer, ammo, tray, crosshair, prints or player list. Observed 13.                                                                                                                                                                                                                                                                    |
| `shell/PureHud.tsx` `PureHud` (`:592`), `DebugPanels` (`:518`), `:32`, `:69`, `:112`; `shell/Hud.tsx:14`                                                                                                                                                                                                                                         | 8         | `hud-same.ts panelSame`: phase, turn number, turn client, ammo, last event or a bot's health. Observed 6.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `shell/PureHud.tsx:40 write` (the live field's DOM write)                                                                                                                                                                                                                                                                                        | 12        | `live-text.ts` `cached`: a new string only when the clock text (tenths of a second) or the power text moves; the clock changes at most 10 times a second only while a turn clock runs. Observed 11 (clock).                                                                                                                                                                                                                                                                                                                            |
| `shell/hud/Chat.tsx:133,136,162`, `shell/hud/chat-rules.ts` `wrapLine`, `rowTops`, `shell/hud/CenterPrint.tsx`                                                                                                                                                                                                                                   | 16        | A chat line or print dialog: one per game event (kill line, turn message; `hud-wiring.ts onTick` pushes only on a tick with events). Observed 13.                                                                                                                                                                                                                                                                                                                                                                                      |
| `shell/use-game-state.ts` `useGameState`, `useGameStateWhere`, `useEventCount`; `shell/game-bus.ts` `dispatch`, `reduce`; `shell/hud-scale.ts` `hudScale`, `fitScale`                                                                                                                                                                            | 16        | The bus replaces `MatchHud` only when `matchSame` is false (the two rows above), and `reduce` runs for it. Observed 15.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `audio/match-audio.ts` `handleTick` (`:333`), `placeListener` (`:82`)                                                                                                                                                                                                                                                                            | 60        | `AudioParam.value` setters, written only when the listener (`:182-210`, `written[]`) or a source gain (`:553-561`, `:610-619`, `shown`) changes: the listener follows the projectile while it flies (about 1 s per shot). Measured (`work/t-331/alloc-probe-audio.ts`): `handleTick` with a context and a still listener 0.02 B per call; with the listener moving every call 4 B per call against fake plain-object params; the browser's setter boxes its double argument, which is the 7 B/frame the gate shows. Observed 31 to 37. |

Per-tick text (attempt 6): the tick counter is ten digit spans written with the constant strings `'0'` to `'9'` (`live-text.ts writeDigits`, `shell/PureHud.tsx LiveDigits`), so `tickText` is no longer built per tick. The clock text changes at most 10 times a second (above), power on a change.

## Questions

## Attempt log

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** Checked `hud-same.ts classicSame` (`:64-81`): it re-renders on power and on pitch/yaw tenths. `match-hud.ts:245` copies `snapshot.hud.power` each tick. The harness holds fire for 600 ms (`allocation.ts:85`). `packages/codec/src/msgpack.ts`: `wrapArray`/`wrapObject` return the input when nothing changes and copy in `Object.entries` order otherwise; `encode` still copies (`new Uint8Array(typedArray)`). Codec tests 36 pass. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1: about 128 sites of its paths per run. The biggest: `PureClassicHud` 158 B/frame, `PureHud` up to 80, `Chat` 41-47, `gui-text` 37-39, `Hud.tsx` 23, all in 13 frames; `match-driver advanceBlock` 11-13 (49-52 frames) and `stepOnce` 3; `match-audio handleTick` 5-9 (20-41 frames). The `glyphLayout` site filed under `gui-font.ts` is this task's too: its bytes are `Chat.tsx:133` > `chat-rules.ts:145 wrapLine` re-wrapping every line on each render (`work/t-314-final/callers.mjs`). Proposed entries rejected, none has a maxFrames from code. React 8/16: `classicSame` changes every tick while a player charges or aims, so the code gives no bound; the 13 seen is the harness's 600 ms hold. Live text 12: its own trigger allows 10 changes a second, up to 100 in a window. `match-audio` 60: observed 31-41 rounded up; flight time is unbounded. Chat 16: an observed count. The `AudioParam.value` boxing is a browser-API boundary; accepting it needs an owner decision. Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before.
- **Diff.** none against invariants; `eslint-disable-next-line prefer-for-of` suppressions carry reasons. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** FAIL on item 1: React renders per tick while aiming or charging (owner rule: move the per-tick parts to the canvas or to live DOM writes), Chat re-wrapping, `match-driver` per-frame argument boxing (`deltaMs`/`alpha` at the engine-driver-session boundary, with T-340/T-335), and `match-audio` (fix or owner decision).

### 2026-11-17 attempt 6 (second budget, 2/3; re-analyst, Sonnet): rule v3 items

- Tick counter: ten digit spans written with the constant strings `'0'` to `'9'` (`shell/live-text.ts writeDigits`, `shell/PureHud.tsx LiveDigits`; `dd` `textContent` still equals `String(tick)`, so `e2e/net.ts` reads it unchanged; tested in `live-text.test.ts`). `tickText` is gone from the gate (k1, k2). The clock and power text stay strings built only when the shown text changes.
- `handleTick`: measured with `work/t-331/alloc-probe-audio.ts` (a fake context whose listener params count writes): 0.02 B per call with the listener still, 4 B per call with it moving every call against plain-object params. In the browser the same writes go through `AudioParam.value`, which boxes its double argument: the 7 B/frame left in the gate (31 to 37 frames, `:333`) is that setter, bounded by the `written[]` and `shown` guards. Not ours: a `steady` entry is proposed with maxFrames 60 and the trigger from code (table under "Accepted sites (proposed)").
- React on-change sites: `steady` entries with maxFrames and trigger per group, derived from `work/t-331/j1.out..k2.out`, in the same section.
- `match-driver.ts advance` (12 to 16 B/frame) and `stepOnce` (2 to 4): measured in node with `work/t-331/alloc-probe-driver.ts` (real session, TurboFan after 60 000 warm-up calls): `advance` costs 1.3 to 5.7 B per call over runs (the heap-delta probe is noisy at this size: variants that remove the fed update, the frame read or `onTick` moved it between 5.7 and 21 B with no consistent order, so no single line is proven). Not a driver-owned shape: the doubles of the call are `deltaMs` (a double argument from the engine's draw call into `advance`) and `alpha` (an argument of `session.frame(alpha, read)`, `sim-wasm.ts`, T-340's file now); a double argument to a call that is not inlined is a heap number (`docs/research/hud-allocation.md`, pattern 1), attributed to the caller frame. The driver's own state is already cells (`fed`, the loop's `cell`) and the report is one reused object. HYPOTHESIS (not proven): the residue is those two argument boxes. Clean fix needs the call sites of others: the engine writes `deltaMs` into a cell and `session.frame` reads `alpha` from a cell (T-330 and T-340). Proposed rule v2 `steady` entry until then, since a per-frame entry has no maxFrames: none; it is a real per-frame cost of 12 to 16 B, tiny, and bounded (no growth), so the owner decides between an `api-boundary` kind and the cell change.
- Gate, settle 10 shots, 11 400+ frames (not a shared-GPU run), under `flock work/.gpu-measure.lock`: `work/runs/dc77178-e22581a899b64520/t331-allocation-k1.result`, `work/runs/dc77178-fd3aecc6b7ad643a/t331-allocation-k2.result` (FAIL; different keys, others edited the tree between). Left in my paths: camera-rig `orbitPose` 51 to 57 and `thirdPersonPose` 16 to 18 (T-340's ray cast), `match-driver advance`/`stepOnce` and `input-block` (T-335), `handleTick`/`placeListener` and the React sites (the proposed entries), tails of 0.2 to 0.7 B/frame (1 to 3 samples). Restart and planted control: see the records in the reply.

### 2026-11-17 attempt 5 continued (same attempt; settle of 10 shots, pooled-record fix, classification)

- Correctness (orchestrator, T-335 bisect): the pooled entity records broke `scripted-inputs.ts` (kept `shooter.curr` and positions across ticks; the MVP match ran 3x longer). Fixed there (`here` at `:150-154`, `aidShot`, `turnSent` copies), plus `audio/match-audio.ts playProfile` (it kept `bot.curr.position` for the async start; now copied per cue). Consumer audit and the one-tick rule: `docs/mail/T-314.md` (reply of 2026-11-17) and the header of `match/frame-reader.ts`. MVP 7/7 after the fix: `work/runs/dc77178-c519d130a1ee0f2f/t331-mvp-i.result`.
- Restart 1/1 `work/runs/dc77178-9866076c27abce50/t331-restart-j.result`; planted control FAILs as expected `work/runs/dc77178-38ccede4d9ab166d/t331-restart-plant-j.result`.
- Gate (settle 10 shots) FAIL both runs, but not on one key (the tree moved between them: others' edits): `work/runs/dc77178-28d746df243b91ce/t331-allocation-j1.result`, `work/runs/dc77178-c734c0312061bbb4/t331-allocation-j2.result`. Earlier pairs on one key: `dc77178-85ef85f403ab8af0` (e1, e2) and `dc77178-7d5632e81d595b34` (f1, f2), also FAIL. Same sites in all: the list below.
- Classification of every site of my paths still listed (evidence: gate j1/j2 and the 120 s diagnostic `work/t-327/exp/out/T331c4.heapprofile`, where the sites 1 to 3 are absent):
  (a) fixed or another task's code: `match-driver advance`/`stepOnce` 9 to 13 and 3 B/frame, `input-block writeInputs` 10 to 12: T-335's (`session.step` and input encoding; node probe `work/t-331/alloc-probe.ts`: 1.1 B per `advance` without a tick, about 74 B per simulated tick with constant inputs). `interpolation.ts toScene`: T-330's. `rig.sample(alpha)` (manual clock, 12 B/frame): called by T-330's engine with a double argument. T-330's `RayCast.t/normal` out-param proposal (docs/mail/T-314.md) was not applied: `renderer/match-engine.ts` still has the old closures, so changing `camera-rig.ts` alone breaks the build.
  (b) reasonable as is, rule-change proposal: 1. `match/camera-rig.ts orbitPose` 55 and `thirdPersonPose` 15 to 17 B/frame (245 and 72 frames): they run only while a shot is followed (orbit mode, a second or two per shot) and are called about once per frame, so even 10 shots leave them in Sparkplug, which boxes every double a function computes. Evidence: the same code shows no site after 120 s of shooting (T331c4); the allocation is the V8 tier, not the code shape (inline forward vector, `hypot3`, unrolled axes already done). Proposal: a `warm-up` acceptance kind or a per-function call count before the window opens. 2. `audio/match-audio.ts handleTick` 7 B/frame (31 frames, `:333`) and `placeListener` 0.4 to 3 (`:82`): `AudioParam.value` setters take a double; written only on change (`written[]` guard `:182-210`, `shown` guards `:553-561`, `:610-619`), so they run while a followed projectile moves the listener (about 1 to 2 s per shot). maxFrames 300, trigger: the listener or a tracked source moves. 3. Tails of 0.2 to 0.9 B/frame (`hud-wiring onTick`, `frame-reader eventAt/readEntities/readTail`, `match-audio start`, `water-sounds coverageInto`): 1 to 4 samples each, LATE/DECAYING (tier-up, or a first event); rule proposal: no failure under 2 distinct frames of one run, as SINGLE already is. 4. `shell/live-text.ts clockText/tickText/powerText` (a string per displayed change: `live-text.ts:2`, `:4`; one per tick for the tick counter): maxFrames 12 per 10 s window is wrong for it (changes every tick); proposed as dev-panel text.
- Not done: the gate with no unaccepted site; one gate pair on one key after the last tree change.

### 2026-11-17 attempt 5 (second budget, 1/3; re-analyst, Sonnet)

Did (technique `docs/research/hud-allocation.md`; each fix measured with `work/t-331/alloc-probe.ts`, a node `--expose-gc` heap-delta probe of the real reader, `fillMatchHud`, audio and bus):

- `frame-reader`: `readTail` was 10.6 B per tail frame, all from `rowScratch.length = 0` then `push` (and the tray scratch): the backing store is freed and regrown every tick. Now index writes, cut to length only on a change: 0.07 B. `sameVec(x, y, z)` calls inlined (double arguments), `seen` Set replaced by a frame stamp map (a cleared Set is a new table), number fields of the HUD buffer written only when they differ, `freshEventsAfter` indexed. `readEntities` no longer shows in the 120 s diagnostic.
- `fillMatchHud` 19 to 0.25 B: the scratch is a full literal (`emptyMatchHud`, number fields start as numbers), `?.`/`??` chains on doubles replaced by branches, `clockAfterShot`/`mountedNameUntil` no longer called with `simMs` each tick (`mountedNameStarts` boolean). `healthRows` indexed loops. `hud-same.ts`: loops instead of `every`, `degrees` only when the radians differ, inline print/mounted-name tests, no `?.` on doubles (`panelSame` 11 to 0.1 B).
- Audio: `footsteps.ts step(bot)` takes the entity (position read inside, range in a `Float64Array`), `endTick()` replaces `keepOnly(ids)` (a mark per record, no Set); same in `water-sounds.ts` (`endTick(sink)`, coverage cached per bot while it does not move, `coverageInto` cell); `match-audio handleTick` has no Set/Map clear (records plus list); `listener.ts moveListener` indexed.
- `footprints.ts onTick` (T-328's file; I edited only the `onTick` hunk and deleted the `const ids = new Set()` line above it, now unused): `tracker.step(bot)`, `tracker.endTick()`.
- `camera-rig.ts`: `rig.sample(alpha)` (cells, same values as the getters, tested; T-330 must call it, mail); `thirdPersonPose`/`orbitPose` inline forward vector, `hypot3`, unrolled axes: `thirdPersonPose` is gone from the 120 s diagnostic. `match-driver.ts`: one reused `TickReport`, indexed loop (call-site lines untouched; `match-driver.test.ts` records a copy of the two fields).
  120 s diagnostic (`SETTLE_SHOOT=1 SETTLE_MS=120000`, heap profile `work/t-327/exp/out/T331c4.heapprofile`, per-site B/frame, baseline of the 2026-11-16 re-architect in brackets): readEntities 0 (was 165), readTail 2.3 (was 19), fillMatchHud 2.9 (was 47), healthRows 0 (was 20), footprints onTick 0 (was 10), thirdPersonPose 0, handleTick 8.4 (was 42), advance 16 and writeInputs 12 (T-335's `session.step` and input encoding: measured 74 B per tick with a constant input list, 1.1 B per frame without a tick, mail), `live-text clockText/tickText` 8 and 2 (a new string each tick for the panel's clock and tick counter).
  Gate (T-336 settle in the tree), same key, 2 runs, both FAIL: `work/runs/dc77178-241ddddf5e7a77b8/t331-allocation-d1.result`, `-d2.result`. Sites of my paths left in the window: `camera-rig` `orbitPose` 87 to 91 B/frame (223 to 236 frames), `thirdPersonPose` 28 to 31, `route` 21 to 23, `orbitElevation`/`orbitYaw`/`clamp` (DECAYING), `handleTick` 33 to 36, `placeListener`; `writeInputs`, `advance` (T-335); `interpolation.ts toScene` (not writable); tail sites of 1 to 5 B (`fillMatchHud`, `freshEventsAfter`, `readTail`); the React on-change sites of "Accepted sites (proposed)". HYPOTHESIS: the camera-rig sites run only in the orbit mode after each shot (about 1 to 2 s, then idle), so their functions stay in a lower tier during the gate's three settle shots and box every double there; the 120 s diagnostic, where they have run for 60 shots, shows none. A warm-up acceptance kind (re-architect proposal F, owner) or a longer settle decides; a call-the-function-at-load warm-up was not done (it would be gaming the gate).
  Other checks: unit tests (shell, match, audio, footprints, codec) 363 + 36 pass; eslint and tsc clean on the touched dirs; Classic 10/10, no re-bless: `work/runs/dc77178-8217828b0973691c/t331-classic-d.result`; restart 1/1: `work/runs/dc77178-8217828b0973691c/t331-restart-d.result` (planted control is part of the restart/gate modes; the gate's `--plant` was not run). MVP 7/7 not run.
  Not done: the gate with no unaccepted site (above), MVP 7/7, `--plant` control rerun, the new accepted-site entries moved to `allocation-sites.ts` (orchestrator). New accepted proposals: `audio/match-audio.ts handleTick` / `placeListener` (the `AudioParam.value` setter takes a double per write, written only when the value changes), `shell/live-text.ts clockText/tickText/powerText` (the panel text is a new string each tick the number changes).

### 2026-11-16 attempt 3 (re-analyst, Sonnet)

Did, per the rulings: (1) the bus no longer replaces `MatchHud` per tick: `hud-same.ts matchSame` (Classic and panel comparisons) decides, `bus.live`
(`LiveMatch`: clock, power, tick, simMs, written in place, `subscribeLive`) carries the per-tick values to `live-text.ts` and `ClassicClock`, and the new
`match/match-hud-feed.ts` (`createMatchHudFeed(...).tick`) fills one scratch `MatchHud` (`fillMatchHud`, no per-tick object, prints/clients/health reused) that the
bus copies only on a change; (2) `frame-reader` entity records are pooled and rewritten in place (`writePose`, `reader.versionOf(id)`); nothing in
`apps/game/src` compared entity identity; (4) Web Audio gain, panner and listener writes only on a change. Tests added: `live-text.test.ts`, `match-hud-feed.test.ts`.
Results (same key `f87d1c8-1d286bdd1684c96a`, two valid runs, both FAIL): `work/runs/f87d1c8-1d286bdd1684c96a/t331-allocation-a3r1.result`, `.../t331-allocation-a3r2.result`
(165 lines of my files in r2). Classic 10/10, no re-bless: `work/runs/f87d1c8-285137cdab823e04/t331-classic4.result` (an earlier run under concurrent edits,
`t331-classic3`, timed out waiting for the match; row 3 alone passed and the rerun passed). Restart 1/1: `work/runs/f87d1c8-3495ac5c9b848f99/t331-restart.result`.
Why the gate still fails: (a) `match-engine.ts:1486-1492` still dispatches a spread `toMatchHud` per tick, so `fillMatchHud` and the bus action still allocate;
T-330 must call `matchHudFeed.tick` (mail, exact lines); (b) `camera-rig.ts` orbit/chase sites and `listener.ts isBeyondMaxAt`, `placeListener` take doubles from the
engine's closures (T-330); (c) React re-renders on change (accepted proposals above, maxFrames 12); (d) `tick-inputs.ts` into `msgpackr` is T-335; (e) `radar-rule.ts` is T-327;
(f) in `frame-reader` (`readEntities` 61, `entityAt` 36+14, `writePose` 11 B/frame) and `match-audio` `handleTick` (58) the in-place code still shows a flat residue I could not attribute
without a node `--trace-opt` pass (HYPOTHESIS: Float32 reads boxed before the in-place store at the Maglev tier).
Not done: the gate on 2 runs with no unaccepted site; MVP 7/7 beyond the restart step.

### 2026-11-16 attempt 2 (re-analyst, Sonnet)

Did: v2 gate run on the attempt-1 tree (`work/runs/0b22109-05c6185926841eb1/t331-allocation-a2r1.result`: 117 sites of my files).
Fixed: `audio/footsteps.ts` records mutated in place with an index list (T-328's request), `water-sounds.ts` (list, no
closure, `Math.sqrt` instead of `Math.hypot`), `listener.ts` (`moveListener` writes in place, `isBeyondMaxAt` returns a boolean),
`match-audio.ts` (bot loop without filter/Set/map, pose written only on a change, indexed loops), `controls.ts` (doubles in a
`Float64Array` cell, `sample`/`view` return reused objects), `input-source.ts` (pooled inputs), `fixed-loop.ts` and
`match-driver.ts` (typed-array cells), `camera-rig.ts` (`route` returns shared objects, `pos` in a cell), `hud-wiring.ts`
(event bookkeeping only on a tick with events, one reused feed object). Second run on that tree:
`work/runs/8dc4245-a2a1098833efffa6/t331-allocation-a2r2.result` (FAIL; 171 lines of my files: the on-change React sites, the
frame-reader and bus design sites and the closure-returned doubles above). Before the last edit of `match-audio.ts`/`listener.ts`
(`isBeyondMaxAt`, indexed loops): final run `work/runs/8dc4245-2e9295b1f338aeab/t331-allocation-a2r3.result` (FAIL, 180 lines of my files; `listener.ts isBeyondMaxAt` still 62 B/frame, `handleTick` 42, `placeListener` 20: the doubles passed to Web Audio setters and from the engine's `position()` closures). Classic 10/10, no re-bless: `work/runs/f87d1c8-0382471e7d024bfe/t331-classic2.result`. Unit tests (audio, match, shell, codec) pass, eslint clean.
Not done: the sites under "Not removed" need rulings or other tasks' call sites; no 2 runs on one key.
Coordinator note on three.js: nothing moved to the canvas; React renders only on change.

### 2026-11-16 attempt 1 (re-analyst, Sonnet)

Did: React stays on change, nothing moved to three.js (coordinator note: no renderer files needed). Debug panel clock, power
and tick are `LiveField`s written into the DOM from the bus (`shell/live-text.ts`), `panelSame` no longer compares them;
`device` text memoised; Classic clock is its own bus-subscribed control (`ClassicHud` `ClassicClock`, `CLOCK_STYLE`), `PlayerList`
is `memo` over the client lines (`clientsSame`, loop, no closures); codec `wrap` returns arrays and plain objects unchanged
when nothing needs framing (same bytes, test added) and `encode` copies with `new Uint8Array`; `encodeTickInputs` fills pooled
objects in wire order; `toMatchHud` reuses `clients` and `health` while equal, loops instead of find/filter/map/some; `fixed-loop`
reuses its result; bus listener arrays cached until subscribe/unsubscribe.
Results: record `work/runs/3de24ab-b04bcbe644a64ab3/t331-allocation-r2.result` (FAIL overall from other tasks' files; first run
`work/runs/3de24ab-a9d3d538740ea7cb/t331-allocation-r1.result`, before the match/bus/clock fixes). In r2 my files list only
readEntities, dispatch (proposed above) and thirdPersonPose (not mine) at 0.1 KB/frame, the rest 0. Classic 10/10, no re-bless:
`work/runs/3de24ab-78bb555abe969c6b/t331-classic.result`. Unit tests of shell, match and codec pass; eslint, tsc clean.
Not done: 2 runs on one key (other workers' edits move the key between runs; r2 is one run), MVP 7/7, restart suite, and the
0 KB sites (audio footsteps/match-audio/water-sounds/listener, radar-rule, kill-lines, input-source, gui-text) left for the gate ruling.

### 2026-11-16 orchestrator: rulings after attempt 2

- INV-DATA-001 requires live state to be plain JSON separate from content definitions; it does not require replacing
  the state object every tick ("replaced, never mutated" is this code's convention, not the invariant). The bus
  replaces `MatchHud` only when HUD-visible data changes; values that change every tick leave React state (owner,
  2026-11-16: move them to a three.js canvas element, or another non-React path) so a render happens only on change.
- `frame-reader`: update pooled plain-data entity records in place (ADR 0024 already reads the sim frame in place);
  consumers that relied on a new object to see a change read a per-entity version counter instead.
- `tick-inputs.ts` msgpackr encoding per tick: moved to T-335 (bridge encoding of inputs, INV-STRUCTURE-005), not this
  task.
- Doubles to Web Audio setters and listener placement: skip the set when the value is unchanged (steady state moves
  nothing); the engine's `position()` closures returning doubles are T-330's to give an out-param form (mail).
- `radar-rule.ts` is T-327's (blocked, with the re-architect); camera-rig and `match-engine.ts:1488` items are T-330's.

### 2026-11-16 orchestrator: blocked at 3/3, to the re-architect with T-327 and T-330

Moved to `blocked/` after attempt 3 (`work/runs/f87d1c8-1d286bdd1684c96a/t331-allocation-a3r1.result`, `-a3r2`: 177 and
165 lines; Classic 10/10 `work/runs/f87d1c8-285137cdab823e04/`; restart 1/1). Left: `match-engine.ts:1486-1492` spread
`toMatchHud` per tick (needs `matchHudFeed.tick`, T-330's file, now the re-architect's), the engine closures' doubles
(camera-rig, `isBeyondMaxAt`, `placeListener`), and own residue (`frame-reader` `readEntities`/`entityAt`/`writePose`,
`match-audio handleTick`) suspected boxed at a lower tier: the same question as T-327 and T-330. `tick-inputs.ts` is
T-335's (implementation now), `radar-rule.ts` T-327's.

### Attempt 4 (re-architect, 2026-11-16, shared with T-327): cause found, stopped at handoff (owner)

- Same investigation as T-327 attempt 4 (`work/t-327/exp/out/`): the first shot events of the match fall inside the
  gate's window and deopt the frame functions to Sparkplug (warm-up). Separately, a double stored into a Vector3
  `x`/`y` or into a plain `{ x, y }` object allocates in TurboFan in the running match (`P1.json`, `P3.json`).
- Steady after 120 s of shooting (`L2.heapprofile`, `bins.mjs`): `frame-reader readEntities` 165 B/frame,
  `fillMatchHud` 47, `match-audio handleTick` 42, `readTail` 19, `healthRows` 20, `footprints onTick` 10. These are
  real code-shape residue for a worker: number fields of pooled records must be initialised as doubles and never set
  to `null`, or kept in typed arrays; no doubles across calls that are not inlined.
- Done for this task in `renderer/match-engine.ts`: the per-tick spread dispatch is replaced by
  `matchHudFeed.tick(...)`. Not done: the out-param forms of the engine `position()` closures, and the `camera-rig`
  scalar getters (`eyeElevation`, `headYaw`, `orbitYaw`, `orbitElevation` return doubles from closures). Both need
  `match/camera-rig.ts` and the audio files, which are this task's.
- Next: the gate change (T-327 entry), then a worker on the sites above, then the gate twice on one key.

### 2026-11-17 orchestrator: back to open, second budget

Technique: `docs/research/hud-allocation.md`. T-330 seeds the three.js depth-texture size in `webgpu.ts` first; that
removes every Vector3-store site. Sites and fix: `frame-reader readEntities` 165 B/frame, `readTail` 19,
`fillMatchHud` 47, `healthRows` 20, `match-audio handleTick` 42, `footprints onTick` 10: number fields of pooled
records initialised as doubles and never set to `null`, or `Float64Array` cells; `camera-rig` getters (`eyeElevation`,
`headYaw`, `orbitYaw`, `orbitElevation`) to out-param or cell forms. `match-engine.ts:1486-1492` already uses
`matchHudFeed.tick` (re-architect edit, accepted by the owner 2026-11-17). Owner accepted the radar cells too.

### Attempt (re-analyst, 2026-11-17): audio e2e regression, stale references in the debug handle

- Cause: not the audio code. `e2e/audio.ts` keeps `e.curr.position` of `window.botzin.match.snapshot()` across ticks; the pooled frame-reader records (valid one tick, `frame-reader.ts` header) rewrite those arrays in place, so the expected shooter and runner positions were the last tick's, not the cue's (`botPosition` stale; `atBots: 0`). The panner positions were right.
- Fix: `match-engine.ts` handle `snapshot: () => structuredClone(latest)` (dev and debug handle only, not on the frame path); frame reader and audio untouched, allocation work kept.
- Records: `work/runs/55cd22d-7d8c06c1d072cabb/fix-audio.result` (dev:audio all ok, PASS), `.../fix-restart.result`.

### Closed with T-400 (orchestrator, 2026-11-19, session 9)

The owner merged this task into T-400 (2026-11-18) and, closing it, replaced the zero-allocation target
(2026-11-19): avoid per-frame allocation in the three.js canvas path, accept a minimal measured residue by name,
re-profile after each big milestone; the React and JavaScript UI is outside the rule. Its sites are in the React UI, which the rule no longer covers (`UI_MODULES`); the partial work stays in `work/t400/shell/t400-shell.patch` for the HUD update. T-400's rounds were
validated by V13 and V14 (`work/par/val-v13/verdict.md`, `work/par/val-v14/verdict.md`); its gate passes twice on
`13578bd-22c36367338c4c5c` (`work/t400/t400-close4-1.log`, `-2.log`).

- **Owner, 2026-11-19 (session 9):** "Close with T-400": T-400's validator verdicts (V13, V14) count for this task.
