# T-182: Camera turning rate outside the `active` phase

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a Bun test (or headless e2e probe) shows that the camera's per-frame update in `starting`,
  `ending` and every other non-`active` phase runs once per rendered frame, at the same rate and smoothness as in
  `active` (same code path or a cited reason it differs), and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice,
  `e2e/waiting-camera.ts` and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-170, T-178

## Objective

Camera turning looks as smooth outside the `active` phase (for example `ending`) as it does in `active`.

## Done when

- [x] Cause found and cited (file:line in the port)
- [x] Camera updates every rendered frame in every phase (test)
- [x] Suites pass (orchestrator)

## Notes / evidence

- **Owner report (2026-11-09):** when the phase is not `active` (for example `ending`), the camera's turning rate or
  fps is not the same as in `active`: turning looks choppy. Where to look only; the camera rules stay as ported
  (T-169, T-170, T-178, `research/camera.md`).
- **Cause (Phase 1, read-only, T-182 attempt 1):** the chase camera used in `active` (target kind `bot`) is drawn with
  the head angles interpolated at the frame's tick fraction: `match-engine.ts:1459-1461` reads `rig.eyeElevation(alpha)` and
  `rig.headYaw(alpha)`, which lerp `head.prev*` to `head.*` (`camera-rig.ts:403-408`). The orbit camera used in every other
  phase (`botOrbit`, `object`, `point`, `item`; `ending`, `starting` waiting, `flying`) reads `rig.orbit.elevation` and
  `rig.orbit.yaw` raw (`match-engine.ts:1490-1491`). `rig.orbit` has no `prev` copy and no alpha getter
  (`camera-rig.ts:309`), and `route` changes it once per sim tick only (`camera-rig.ts:342-343`, the idle follow
  `:358-361`), so the orbit angles step at the tick rate (31.25 Hz) while the frame rate is higher. Not a phase gate: the
  rig runs the same every frame; the orbit branch just lacks interpolation. The centre is already interpolated (holder
  position, `eyeOf`), so only the turning is choppy. Phase `active` shows no chop because it is the bot chase path.
- **Fix plan (Phase 2):** (1) `apps/game/src/match/camera-rig.ts`: add `prevYaw`/`prevElevation` to the orbit state, copy
  current to prev at the start of each orbit `route` call (and set both to the start angles when `orbiting` changes, so a
  new orbit does not sweep), add `orbitYaw(alpha)` and `orbitElevation(alpha)` getters like `headYaw`. (2)
  `apps/game/src/renderer/match-engine.ts:1490-1491` (re-read first; T-181 has edits there): use the getters with
  `snapshot.alpha` instead of `rig.orbit.*`. Values and per-tick rules unchanged. (3) Test in
  `apps/game/src/match/camera-rig.test.ts`: after one orbit `route` tick with a yaw delta, `orbitYaw(0.5)` is half way
  between the previous and current angle, `(0)` the previous, `(1)` the current; a fresh orbit start returns the start
  angle at every alpha. It fails before (getters absent).
- HYPOTHESIS (superseded by the cause above): outside `active`, the camera follows the sim tick or a snapshot rate instead of the render frame, or
  interpolation is skipped.

## Questions

## Attempt log

### Attempt 1 (Phase 1, read-only)

- **Change:** none (code untouched). **Evidence:** the cause and plan in Notes (file:line cited). **Checks:** none run;
  Phase 2 adds the Bun test. Done-when stays unticked until check output exists.

### Attempt 2 (Phase 2, same dispatch; Attempts stays 1/3)

- **Change:** `camera-rig.ts`: `orbitPrev` (kept apart so `rig.orbit` is unchanged), copied from `orbit` at the start of each
  orbit `route` and set equal to the start angles when `orbiting` changes (a cut, no blend); getters `orbitYaw(alpha)`,
  `orbitElevation(alpha)`. `match-engine.ts:1490-1491` use them with `snapshot.alpha` (re-read after T-181). The yaw is never
  wrapped (`route` only adds deltas and lerps toward `start.yaw`), so a plain lerp is the shortest path; tested.
- **Checks:** new test "the orbit angles interpolate between ticks and cut at a new orbit (T-182)" in `camera-rig.test.ts`
  (fails before: getters absent). `bun test src/match src/renderer`: 397 pass, 1 fail (`loaded-world.test.ts`, needs
  `agent-browser`, not on PATH here; unrelated). Typecheck and lint clean; Prettier run on touched files.
- Done-when: cause ticked by Phase 1; "every frame" and suites await the orchestrator.

- **Orchestrator review (2026-11-09): PASS.** Diff read: `orbitPrev` copied at the start of each orbit `route`, reset
  to the start angles on a new orbit or target (a cut, no blend); `match-engine.ts` reads `orbitYaw`/`orbitElevation`
  at `snapshot.alpha`; the yaw is never wrapped. Suites (`work/s-0109e/`): Classic 10/10, e2e exit 0, MVP 7/7 twice,
  presets PASS, completion line exit 0. `waiting-camera` failed once on "mode bot on its own turn" (modes
  `botOrbit`, `bot`: one sample during the hand-over into the client's turn; T-182 does not touch modes) and passed
  6/6 on rerun (`waiting2.log`). Flake to watch. Done.
