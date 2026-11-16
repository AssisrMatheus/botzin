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
- **Attempts:** 3/3
- **Depends on:** T-214 (the gate and the site list)

## Objective

The React HUD, match glue, audio and codec allocate nothing per frame or per tick in steady-state play (owner rule, 2026-11-11: heap may grow
with the app; per-frame allocation in port code may not).

## Done when

- [ ] Gate shows no site of these files on either clock, 2 runs on one key (record paths)
- [ ] Accepted sites (proposed), if any, each with a cited reason
- [ ] Module tests, Classic 10/10, MVP 7/7, restart and planted control pass

## Notes / evidence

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

## Accepted sites (proposed)

(Attempt 2: superseded by the v2 list below; the entries above are kept for the record.)

- `src/match/frame-reader.ts:251 readEntities` (0.1 KB/frame real clock): the entity list and each changed entity are new
  objects only when an entity moved or changed (the reader reuses unchanged ones, T-165); allocated only on a change, at tick rate.
- `src/shell/game-bus.ts:98 dispatch` (0.1): the bus replaces its state object when the match HUD changed (`reduce`, immutable
  store, INV-DATA-001); once per changed tick.
- `src/match/camera-rig.ts:26 thirdPersonPose` is not allocation in that function (it writes into scratch); the bytes come from
  the `RayCast` closure passed by `renderer/match-engine.ts:2036` (T-330's file): see docs/mail/T-331.md.

### v2 proposals (attempt 2): `maxFrames` and trigger per site

React re-renders on a change of what they show, 7 to 11 distinct frames in the real-clock window of 10 s (a once-per-second
text gives 11; `work/t-331/a2r2.out`), so `maxFrames` 12 each, trigger the cited value change:

- `shell/hud/PureClassicHud.tsx:57 PureClassicHud` and `:64 text`, `:326`, `shell/hud/gui-text.tsx:50 GuiTextView` and `:86`, `shell/hud/ClassicHud.tsx:34`:
  render on a change of the pitch/yaw degrees (`classic-text.ts degrees`), the power, the wind, the tray or the print dialogs
  (`hud-same.ts classicSame`); the turn clock no longer renders them (`ClassicClock`). maxFrames 12.
- `shell/PureHud.tsx:32,69,112,518,592`, `shell/Hud.tsx:14`, `shell/hud/Chat.tsx:133,162`: render on a change of phase, turn,
  active client, ammo, last event or health (`hud-same.ts panelSame`). maxFrames 12.
- `match/controls.ts:258 onKey`, `:114 key`, `:46 codeOf`: one per key press (a browser event). The harness presses fire every
  2 s: 5 presses in the window, maxFrames 6 (down and up of the last press can land in two frames: 7).
- Event-triggered, once per game event: `match/kill-lines.ts:62`, `audio/match-audio.ts:176 play`, `:180 playFile`, `:263 unlock`,
  `audio/footsteps.ts:58,81` (first step of a bot), `match/match-driver.ts:18 freshEvents`, `match/frame-reader.ts:631,288`: maxFrames 6.

### Not removed, and why (needs a ruling)

- `match/frame-reader.ts:251 readEntities`, `:189 entityAt`, `:169 poseAt` (about 190 B/frame, 300 to 370 frames): a new immutable
  `EntityView`/`Pose` per entity that moved, per tick (T-165 reuses unchanged ones). Removing it means mutating entities in place,
  which the renderer's `prev`/`curr` identity checks and `bot-animator` read as "changed"; a design change across T-327/T-329/T-330 files.
- `shell/game-bus.ts:98 dispatch`, `:26 reduce`, `:82 sameMatch`, `match/match-hud.ts:78 toMatchHud`: the bus replaces the
  `MatchHud` state object every tick by INV-DATA-001 ("replaced, never mutated"), and `useGameStateWhere` holds the previous
  object to compare; reusing one object would make every comparison true. `match-engine.ts:1488` also spreads two objects per
  tick (T-330's file: `toMatchHud(report, previous, playerList, feed)` taking the feed would drop one).
- `match/tick-inputs.ts:30` into `msgpackr` (`Packr.pack`, about 57 B/frame, per tick): the encoder's own allocation. Writing the
  bytes by hand is a rewrite of game-message encoding (INV-STRUCTURE-005): asking.
- `match/camera-rig.ts:66 orbitPose`, `:26 thirdPersonPose`, `:305-309 orbit*`, `forwardOf`: doubles returned to or from the
  closures built in `renderer/match-engine.ts` (`cast.t`, `cast.normal`, `rig.orbitYaw(alpha)`); the fix is out-params at those call
  sites (T-330's file).
- `shell/hud/radar-rule.ts:54,88,107` (`radarAngleFrame`, `radarHeadingFrame`, `placeFrame`): T-327 owns the file; mailed.
- `audio/match-audio.ts:78 placeListener` (21 B/frame), `:315 handleTick` iterators: the Web Audio `AudioParam.value` setters take
  a double per call; rewritten to write only on a change, the residue is the setter's argument.

## Questions

## Attempt log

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
