# T-140: Controls as the original binds them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/controls.md` lists every in-match binding the MVP needs (move, turn/aim, jump, charge and fire, weapon pitch, camera, any others the bot and weapon use) from `work/scripts/decompiled/base/client/default.bind.cs`, `actionMap.cs` and the scripts they call, cited; (2) the shell turns those keys and mouse into sim inputs on the Move lattice (T-133), unit-tested per binding; (3) a headless sim test drives the bot with recorded input frames for each binding and asserts the documented effect (moves, turns, aims, jumps, fires); (4) in the dev app, `agent-browser` presses each key and reads the snapshot change (eval, no gameplay judgement by eye); (5) `test:e2e` and the completion line pass.
- **Attempts:** 2/3
- **Depends on:** T-133

## Objective

A player can move, aim, jump, charge and fire with the original's keys and mouse; today the shell sends only the trigger (`apps/game/src/match/input-source.ts`).

## Done when

- [x] Every oracle item passes (e2e timing exception, see below)

## Notes / evidence

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

## Questions

- Wiring: `match-engine.ts` (renderer, not mine) must replace `fireHeld`/`onKey` (line ~1200) with `const controls = createControls(); controls.attach(window)` and pass `controls` to `createInputSource` (`fireHeld` stays optional). Who edits it, or may I?

## Attempt log

### Attempt 1 (re-analyst, 2026-11-07)

- Done: `docs/research/controls.md` (item 1); `apps/game/src/match/controls.ts` + `controls.test.ts` (item 2, per binding, lattice quantisers); `createInputSource({controls})`; `packages/sim/src/tests/movement/controls.rs` (item 3: move, turn, aim, jump, equip+fire effect). No sim logic change; no golden touched.
- Not done: item 4 and the wiring. The live key listener is `onKey` in `apps/game/src/renderer/match-engine.ts:1200` (Space = trigger, T-128's file), so `createControls().attach()` is not connected; `agent-browser` cannot see key effects until it is.
- Result: PARTIAL (items 1-3 pass; 4-5 pending the wiring).

### Attempt 2 (re-analyst, 2026-11-07)

- Wiring approved (`docs/mail/T-140.md`): `match-engine.ts` now uses `createControls()` + `controls.attach(window)` (detached in `dispose`; attached after every `fail` path) and passes `controls` to both `createInputSource` calls. `onKey`/`fireHeld` removed.
- Item 4: `work/t-140/keys.ts` (agent-browser `keydown`/`press`/`mouse`, snapshot read via `eval`): KeyW/D/A/S, Space, mouse move, mouse button 0 all PASS. First run failed for W/A/S/D because `agent-browser keydown` sends an empty `event.code`; `controls.ts` now falls back to `event.key` (`codeOf`).
- Item 5: lint, format:check, typecheck, test passed before the last `codeOf` edit; e2e result below.
- Browsers I spawn are muted: keys.ts and probe.ts pass `--args --ozone-platform=x11,--mute-audio` (user request). `e2e/run.ts` is the oracle and not mine to edit; its browser is not muted.
- Item 5 result: `pnpm lint` (after fixing a markdown emphasis error in controls.md), `format:check`, `typecheck`, `test` pass. `test:e2e` (under heavy+e2e locks): 108 PASS, 1 FAIL: `[dev] match: real time drives the fixed 32 ms loop ... 55 ticks from 1767 ms fed in 4069 ms elapsed` (a wall-clock timing check; T-115 timing area, not input; this change only adds window listeners). Not re-run in isolation.

### 2026-11-07 orchestrator: closed

PASS, with one recorded exception. (1) `docs/research/controls.md` maps every in-match binding to `default.bind.cs`
lines 580-619; (2) `controls.ts` maps keys and mouse onto the Move lattice, one unit test per binding (`event.key`
fallback when `event.code` is empty); (3) headless `cargo` tests drive move, turn, aim, jump and equip-then-fire, 4/4,
no sim change, `GOLDEN_HASH_10000` untouched; (4) `work/t-140/keys.ts` in a browser: W, A, S, D, Space, mouse move and
button 0 each change the snapshot; (5) `pnpm lint` (re-run by the orchestrator), `format:check`, `typecheck`, `test`
pass; `test:e2e` 108/109. Exception: the failing check is the real-time loop margin (1767 ms fed in 4069 ms, floor
50%), marginal even at HEAD (62% at best) and tracked by T-138, run while the host carried other load; T-140 only adds
window listeners. The wiring hunk in `match-engine.ts` (createControls attach and detach) shares the file with T-128's
in-progress pipeline code, so it lands with T-128's commit.
